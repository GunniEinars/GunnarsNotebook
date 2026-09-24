import { useProjectVisibility } from '../store/useProjectVisibilityStore';
import { partitionByProjectVisibility } from '../lib/projectVisibility';
import { ParkedProjectsNotice, useProjectOptionLabel } from '../components/project/ParkedProjectsNotice';
import { useState, useEffect, useCallback, Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { printHtmlReport, downloadCSV } from '../lib/exportUtils';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Plus,
  Send,
  CheckCircle2,
  Clock,
  XCircle,
  RotateCcw,
  FileText,
  Edit2,
  Trash2,
  Filter,
  X,
  Package,
  Layers,
  PlusCircle,
  Download,
  Printer,
  Link2,
  AlignJustify,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { DatePicker } from '../components/ui/date-picker';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import { useToast } from '../components/ui/toast';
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
import { emitDataChanged, DATA_CHANGED_EVENT } from '../lib/toolExecutor';
import type { Project } from '@/shared/types';
import type { Transmittal as TransmittalWire } from '../lib/bindings';
import { formatDate } from '../lib/dateFormat';

import { TRANSMITTAL_STATUSES } from '../lib/registerStatus';
import { BulkActionBar } from '../components/registers/BulkActionBar';
import { applyToSelection, describePartialFailure } from '../lib/bulkRegisterUpdate';

// ── Types ─────────────────────────────────────────────────────────────────────

export type TransmittalStatus =
  | 'draft'
  | 'sent'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'superseded'
  | 'cancelled';

export type TransmittalType =
  | 'drawings'
  | 'cost_proposal'
  | 'boq'
  | 'specification'
  | 'rfi_response'
  | 'report'
  | 'contract'
  | 'other';

export interface DrawingRow {
  drawingNo: string;
  rev: string;
  title: string;
  discipline: string;
  status: string;
  date: string;
  preparedBy: string;
  remarks: string;
}

// Derived from the ts-rs–generated wire type (Rust Transmittal = source of truth).
// Overrides the fields the UI transforms: type/status enums, drawings parsed from
// JSON into rows, and a non-null projectId + UI-only projectName.
export interface Transmittal extends Omit<TransmittalWire, 'type' | 'status' | 'drawings' | 'projectId'> {
  type: TransmittalType;
  status: TransmittalStatus;
  drawings: DrawingRow[];
  projectId: string;
  projectName?: string;
}

// ── Config ────────────────────────────────────────────────────────────────────

// Translation function shape — module-level helpers (print/CSV/status label
// lookups) run outside React so they take `t` as a parameter rather than the hook.
type TFn = (key: string, options?: Record<string, unknown>) => string;

const STATUS_CONFIG: Record<TransmittalStatus, { labelKey: string; color: string; icon: React.ComponentType<any> }> = {
  draft:        { labelKey: 'registers:transmittalStatusDraft',        color: 'bg-muted text-muted-foreground border-border',                icon: FileText },
  sent:         { labelKey: 'registers:transmittalStatusSent',         color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',    icon: Send },
  under_review: { labelKey: 'registers:transmittalStatusUnderReview', color: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300', icon: Clock },
  approved:     { labelKey: 'registers:transmittalStatusApproved',     color: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300',  icon: CheckCircle2 },
  rejected:     { labelKey: 'registers:transmittalStatusRejected',     color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300',         icon: XCircle },
  superseded:   { labelKey: 'registers:transmittalStatusSuperseded',   color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300', icon: RotateCcw },
  cancelled:    { labelKey: 'registers:transmittalStatusCancelled',    color: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',     icon: X },
};

// Safe accessor — a transmittal whose status isn't in STATUS_CONFIG (legacy/dirty data)
// must NOT crash the page. Falls back to a neutral chip showing the raw status string.
function statusCfg(status: string, t: TFn): { label: string; color: string; icon: React.ComponentType<any> } {
  const known = STATUS_CONFIG[status as TransmittalStatus];
  if (known) return { label: t(known.labelKey), color: known.color, icon: known.icon };
  return { label: status || t('common:unknown'), color: 'bg-muted text-muted-foreground border-border', icon: FileText };
}

const TYPE_LABEL_KEY: Record<TransmittalType, string> = {
  drawings:      'registers:transmittalTypeDrawings',
  cost_proposal: 'registers:transmittalTypeCostProposal',
  boq:           'registers:transmittalTypeBoq',
  specification: 'registers:transmittalTypeSpecification',
  rfi_response:  'registers:transmittalTypeRfiResponse',
  report:        'registers:transmittalTypeReport',
  contract:      'registers:transmittalTypeContract',
  other:         'registers:transmittalTypeOther',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

const EMPTY_DRAWING_ROW: DrawingRow = {
  drawingNo: '', rev: '', title: '', discipline: '', status: '', date: '', preparedBy: '', remarks: '',
};

const DISCIPLINES = ['A', 'S', 'M', 'E', 'C', 'P', 'L', 'F', 'ID', 'LA', 'OT'];
const DRAWING_STATUSES = ['IFC', 'IFR', 'IFT', 'IFB', 'P', 'S', 'H', 'WIP'];

// ── CSV Export ────────────────────────────────────────────────────────────────

function exportTransmittalsToCSV(transmittals: Transmittal[], t: TFn): boolean {
  const headers = [
    t('registers:refNoColumn'), t('common:title'), t('registers:revisionColumn'), t('common:type'), t('registers:sentToLabel'),
    t('registers:dateSentLabel'), t('common:status'), t('common:project'), t('registers:linkedRfi'), t('registers:drawingCountColumn'), t('common:description'),
  ];
  const rows = transmittals.map(tx => [
    tx.refNo, tx.title, tx.revision, t(TYPE_LABEL_KEY[tx.type]), String(tx.sentTo ?? ''),
    tx.sentDate ? formatDate(tx.sentDate) : '',
    statusCfg(tx.status, t).label, tx.projectName || tx.projectId, tx.linkedRfiId || '',
    String(tx.drawings?.length || 0), tx.description,
  ]);
  return downloadCSV(headers, rows, `transmittal-register-${new Date().toISOString().slice(0, 10)}.csv`);
}

// ── Print Report ──────────────────────────────────────────────────────────────

function printTransmittalsReport(transmittals: Transmittal[], projectName: string, t: TFn): boolean {
  const fmtDate = (ms: number | null) => ms ? formatDate(ms) : '—';
  const now = formatDate(Date.now());

  const statusColors: Record<TransmittalStatus, string> = {
    draft:        '#94a3b8',
    sent:         '#3b82f6',
    under_review: '#f59e0b',
    approved:     '#22c55e',
    rejected:     '#ef4444',
    superseded:   '#a855f7',
    cancelled:    '#6b7280',
  };
  const statusBg: Record<TransmittalStatus, string> = {
    draft:        '#f8fafc',
    sent:         '#eff6ff',
    under_review: '#fffbeb',
    approved:     '#f0fdf4',
    rejected:     '#fef2f2',
    superseded:   '#faf5ff',
    cancelled:    '#f9fafb',
  };

  const summary = {
    total: transmittals.length,
    sent: transmittals.filter(t => t.status === 'sent' || t.status === 'under_review').length,
    approved: transmittals.filter(t => t.status === 'approved').length,
    withDrawings: transmittals.filter(t => t.drawings.length > 0).length,
    totalDrawings: transmittals.reduce((n, t) => n + t.drawings.length, 0),
  };

  // Main register table rows
  const tableRows = transmittals.map((tx, i) => `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
      <td style="font-weight:700;font-family:monospace;color:#0f172a;white-space:nowrap">${tx.refNo || '—'}</td>
      <td style="color:#64748b;font-size:8pt">${tx.revision}</td>
      <td style="font-weight:600;color:#0f172a">${tx.title}</td>
      <td style="color:#475569;font-size:8.5pt">${t(TYPE_LABEL_KEY[tx.type])}</td>
      <td style="color:#475569">${String(tx.sentTo ?? '') || '—'}</td>
      <td style="color:#64748b;white-space:nowrap">${fmtDate(tx.sentDate)}</td>
      <td>
        <span style="display:inline-block;padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;
          background:${statusBg[tx.status]};color:${statusColors[tx.status]};
          border:1px solid ${statusColors[tx.status]}40">
          ${statusCfg(tx.status, t).label}
        </span>
      </td>
      <td style="text-align:center;color:${tx.drawings.length > 0 ? '#3b82f6' : '#94a3b8'};font-weight:${tx.drawings.length > 0 ? '700' : '400'}">
        ${tx.drawings.length > 0 ? tx.drawings.length : '—'}
      </td>
      <td style="font-size:8pt;color:#64748b;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${tx.description || ''}</td>
    </tr>
  `).join('');

  // Per-transmittal drawing register sections
  const drawingSections = transmittals
    .filter(tx => tx.drawings.length > 0)
    .map(tx => `
      <div class="drawing-section">
        <div class="drawing-header">
          <span class="drawing-ref">${tx.refNo || '—'}</span>
          <span class="drawing-title">${tx.title}</span>
          <span class="drawing-meta">${t('registers:drawingMetaSentToDate', {
            drawingCount: tx.drawings.length === 1 ? t('registers:drawingCountOne', { n: tx.drawings.length }) : t('registers:drawingCountOther', { n: tx.drawings.length }),
            sentTo: String(tx.sentTo ?? '') || '—',
            date: fmtDate(tx.sentDate),
          })}</span>
        </div>
        <table class="drawing-table">
          <thead><tr>
            <th style="width:90px">${t('registers:drawingNoColumn')}</th>
            <th style="width:40px">${t('registers:revColumn')}</th>
            <th>${t('common:title')}</th>
            <th style="width:45px;text-align:center">${t('registers:discColumn')}</th>
            <th style="width:45px;text-align:center">${t('common:status')}</th>
            <th style="width:70px">${t('common:date')}</th>
            <th style="width:80px">${t('registers:preparedByColumn')}</th>
            <th>${t('registers:remarksColumn')}</th>
          </tr></thead>
          <tbody>
            ${tx.drawings.map((d, i) => `
              <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
                <td style="font-family:monospace;font-weight:700;color:#0f172a">${d.drawingNo || '—'}</td>
                <td style="text-align:center;color:#475569">${d.rev || '—'}</td>
                <td style="color:#0f172a">${d.title || '—'}</td>
                <td style="text-align:center;font-weight:600;color:#6366f1">${d.discipline || '—'}</td>
                <td style="text-align:center;font-weight:700;color:#0891b2">${d.status || '—'}</td>
                <td style="color:#64748b;font-size:8pt">${d.date || '—'}</td>
                <td style="color:#475569">${d.preparedBy || '—'}</td>
                <td style="color:#94a3b8;font-size:8pt">${d.remarks || ''}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `).join('');

  const html = `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8">
<title>${t('registers:transmittalRegisterTitle')} — ${projectName}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4 landscape;margin:0}
  body{margin:12mm 14mm;font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:9.5pt;color:#1e293b;background:#fff}
  /* Header */
  .report-header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px;padding-bottom:12px;border-bottom:2px solid #0f172a}
  .report-title{font-size:20pt;font-weight:800;color:#0f172a;letter-spacing:-0.5px}
  .report-sub{font-size:9.5pt;color:#64748b;margin-top:3px}
  .report-date{font-size:8.5pt;color:#94a3b8;text-align:right;margin-top:4px}
  /* Stats */
  .stats{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:18px}
  .stat{padding:8px 12px;border-radius:6px;border:1px solid #e2e8f0;background:#f8fafc}
  .stat-val{font-size:18pt;font-weight:800;line-height:1;color:#0f172a}
  .stat-lbl{font-size:7.5pt;font-weight:600;letter-spacing:.07em;text-transform:uppercase;color:#94a3b8;margin-top:2px}
  /* Register table */
  .section-title{font-size:10pt;font-weight:700;color:#0f172a;letter-spacing:.03em;text-transform:uppercase;margin-bottom:8px;padding-bottom:5px;border-bottom:1px solid #e2e8f0}
  table{width:100%;border-collapse:collapse}
  th{background:#0f172a;color:#fff;text-align:left;padding:5px 8px;font-size:7.5pt;font-weight:600;letter-spacing:.07em;text-transform:uppercase;white-space:nowrap}
  td{padding:5px 8px;border-bottom:1px solid #f1f5f9;vertical-align:middle}
  /* Drawing sections */
  .drawing-section{margin-top:18px;page-break-inside:avoid}
  .drawing-header{display:flex;align-items:baseline;gap:10px;margin-bottom:6px;padding:6px 10px;background:#f1f5f9;border-radius:5px;border-left:3px solid #3b82f6}
  .drawing-ref{font-family:monospace;font-weight:800;font-size:9.5pt;color:#1e40af;white-space:nowrap}
  .drawing-title{font-weight:700;color:#0f172a;font-size:9.5pt;flex:1}
  .drawing-meta{font-size:8pt;color:#64748b;white-space:nowrap}
  .drawing-table th{background:#1e40af;font-size:7pt}
  .drawing-table td{font-size:8.5pt;padding:4px 8px;border-bottom:1px solid #f1f5f9}
  /* Footer */
  .footer{margin-top:20px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:7.5pt;color:#94a3b8}
  .page-break{page-break-before:always}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style>
</head><body>

<div class="report-header">
  <div>
    <div class="report-title">${t('registers:transmittalRegisterTitle')}</div>
    <div class="report-sub">${projectName}</div>
  </div>
  <div class="report-date">${t('registers:generatedOn', { date: now })}<br>${transmittals.length === 1 ? t('registers:transmittalCountOne', { n: transmittals.length }) : t('registers:transmittalCountOther', { n: transmittals.length })}</div>
</div>

<div class="stats">
  <div class="stat"><div class="stat-val">${summary.total}</div><div class="stat-lbl">${t('common:total')}</div></div>
  <div class="stat"><div class="stat-val" style="color:#3b82f6">${summary.sent}</div><div class="stat-lbl">${t('registers:inTransitLabel')}</div></div>
  <div class="stat" style="background:#f0fdf4;border-color:#bbf7d0"><div class="stat-val" style="color:#16a34a">${summary.approved}</div><div class="stat-lbl">${t('registers:transmittalStatusApproved')}</div></div>
  <div class="stat" style="background:#eff6ff;border-color:#bfdbfe"><div class="stat-val" style="color:#2563eb">${summary.withDrawings}</div><div class="stat-lbl">${t('registers:withDrawingsLabel')}</div></div>
  <div class="stat" style="background:#f0f9ff;border-color:#bae6fd"><div class="stat-val" style="color:#0284c7">${summary.totalDrawings}</div><div class="stat-lbl">${t('registers:totalDrawingsLabel')}</div></div>
</div>

<div class="section-title">${t('registers:registerSummaryTitle')}</div>
<table>
  <thead><tr>
    <th style="width:80px">${t('registers:refNoColumn')}</th>
    <th style="width:35px">${t('registers:revColumn')}</th>
    <th>${t('common:title')}</th>
    <th style="width:100px">${t('common:type')}</th>
    <th style="width:120px">${t('registers:sentToLabel')}</th>
    <th style="width:75px">${t('registers:dateSentLabel')}</th>
    <th style="width:90px">${t('common:status')}</th>
    <th style="width:50px;text-align:center">${t('registers:dwgsColumnShort')}</th>
    <th>${t('registers:descriptionNotesColumn')}</th>
  </tr></thead>
  <tbody>${tableRows || `<tr><td colspan="9" style="text-align:center;color:#94a3b8;font-style:italic;padding:16px">${t('registers:noTransmittalsTable')}</td></tr>`}</tbody>
</table>

${drawingSections ? `
  <div class="page-break"></div>
  <div class="section-title" style="margin-top:0">${t('registers:drawingRegistersTitle')}</div>
  ${drawingSections}
` : ''}

<div class="footer">
  <span>${t('registers:transmittalRegisterTitle')} — ${projectName}</span>
  <span>GunnarsNotebook · ${now}</span>
</div>

</body></html>`;

  return printHtmlReport(html);
}

function printTransmittal(transmittal: Transmittal, t: TFn) {
  const rows = transmittal.drawings.length > 0 ? `
    <h3 style="margin:16px 0 8px">${t('registers:drawingRegisterHeading')}</h3>
    <table border="1" cellpadding="4" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:11px">
      <thead><tr style="background:#eee">${[t('registers:drawingNoColumn'), t('registers:revColumn'), t('common:title'), t('registers:discColumn'), t('common:status'), t('common:date'), t('registers:preparedByColumn'), t('registers:remarksColumn')].map(h=>`<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${transmittal.drawings.map(d=>`<tr><td>${d.drawingNo}</td><td>${d.rev}</td><td>${d.title}</td><td>${d.discipline}</td><td>${d.status}</td><td>${d.date}</td><td>${d.preparedBy}</td><td>${d.remarks}</td></tr>`).join('')}</tbody>
    </table>` : '';
  const html = `<!DOCTYPE html><html><head><title>${transmittal.title}</title>
    <style>body{font-family:Arial,sans-serif;font-size:12px;padding:20px}h1{font-size:18px}h2{font-size:14px;margin-top:12px}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px 8px}@media print{body{padding:0}}</style>
    </head><body>
    <h1>${transmittal.title}</h1>
    <table border="1" cellpadding="4" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:12px">
      <tr><th>${t('registers:referenceNoLabel')}</th><td>${transmittal.refNo || '—'}</td><th>${t('registers:revisionColumn')}</th><td>${transmittal.revision}</td><th>${t('common:type')}</th><td>${t(TYPE_LABEL_KEY[transmittal.type])}</td></tr>
      <tr><th>${t('registers:sentToLabel')}</th><td>${transmittal.sentTo || '—'}</td><th>${t('registers:dateSentLabel')}</th><td>${transmittal.sentDate ? formatDate(transmittal.sentDate) : '—'}</td><th>${t('common:status')}</th><td>${statusCfg(transmittal.status, t).label}</td></tr>
      ${transmittal.linkedRfiId ? `<tr><th>${t('registers:linkedRfi')}</th><td colspan="5">${transmittal.linkedRfiId}</td></tr>` : ''}
    </table>
    ${transmittal.description ? `<p>${transmittal.description}</p>` : ''}
    ${rows}
    </body></html>`;
  printHtmlReport(html);
}

// ── Form Modal ────────────────────────────────────────────────────────────────

interface TransmittalFormProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initial?: Transmittal | null;
  projects: Project[];
  defaultProjectId?: string;
  onSaved: () => void;
}

function TransmittalForm({ open, onOpenChange, initial, projects, defaultProjectId, onSaved }: TransmittalFormProps) {
  const toast = useToast();
  const { t } = useTranslation(['registers', 'common']);
  const [loading, setLoading] = useState(false);
  const [title, setTitle] = useState('');
  const [refNo, setRefNo] = useState('');
  const [revision, setRevision] = useState('Rev A');
  const [type, setType] = useState<TransmittalType>('drawings');
  const [sentTo, setSentTo] = useState('');
  const [sentDate, setSentDate] = useState<Date | undefined>(undefined);
  const [status, setStatus] = useState<TransmittalStatus>('draft');
  const [description, setDescription] = useState('');
  const [projectId, setProjectId] = useState(defaultProjectId || '');
  const [drawings, setDrawings] = useState<DrawingRow[]>([]);
  const [linkedRfiId, setLinkedRfiId] = useState<string>('');
  const [projectRfis, setProjectRfis] = useState<{ id: string; rfiNo: string; subject: string }[]>([]);

  useEffect(() => {
    if (open) {
      if (initial) {
        setTitle(initial.title); setRefNo(initial.refNo); setRevision(initial.revision);
        setType(initial.type); setSentTo(initial.sentTo);
        setSentDate(initial.sentDate ? new Date(initial.sentDate) : undefined);
        setStatus(initial.status); setDescription(initial.description);
        setProjectId(initial.projectId); setDrawings(initial.drawings || []);
        setLinkedRfiId(initial.linkedRfiId || '');
      } else {
        setTitle(''); setRefNo(''); setRevision('Rev A'); setType('drawings');
        setSentTo(''); setSentDate(undefined); setStatus('draft'); setDescription('');
        setProjectId(defaultProjectId || projects[0]?.id || '');
        setDrawings([{ ...EMPTY_DRAWING_ROW }]);
        setLinkedRfiId('');
      }
    }
  }, [open, initial, defaultProjectId, projects]);

  useEffect(() => {
    if (!projectId) return;
    tauriAdapter.invoke<any[]>('rfi:list', { projectId }).then(list => {
      setProjectRfis((list || []).map(r => ({ id: r.id, rfiNo: r.rfiNo || r.id, subject: r.subject || '' })));
    }).catch(() => {});
  }, [projectId]);

  const updateDrawing = (i: number, field: keyof DrawingRow, value: string) =>
    setDrawings((rows) => rows.map((r, idx) => idx === i ? { ...r, [field]: value } : r));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !projectId) return;
    setLoading(true);
    try {
      const payload = {
        title, refNo, revision, type, sentTo, description, projectId,
        sentDate: sentDate ? sentDate.getTime() : null,
        status,
        drawings: JSON.stringify(type === 'drawings' ? drawings.filter((d) => d.drawingNo || d.title) : []),
        linkedRfiId: linkedRfiId || null,
      };
      if (initial) {
        await tauriAdapter.invoke('transmittal:update', { id: initial.id, data: payload });
        emitDataChanged({ type: 'transmittal', action: 'update', id: initial.id });
        toast.success(t('registers:transmittalUpdatedToast'));
      } else {
        const tx = await tauriAdapter.invoke<any>('transmittal:create', { data: payload });
        if (tx) emitDataChanged({ type: 'transmittal', action: 'create', id: tx.id });
        toast.success(t('registers:transmittalCreatedToast'));
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      console.error('[TransmittalForm] save failed:', err);
      toast.error(t('registers:transmittalSaveFailedToast'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[780px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initial ? t('registers:editTransmittalTitle') : t('registers:newTransmittalButton')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid gap-3 py-2">
          <div className="grid gap-1.5">
            <Label>{t('common:project')}</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger><SelectValue placeholder={t('registers:selectProject')} /></SelectTrigger>
              <SelectContent>
                {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label>{t('registers:documentPackageTitleRequired')}</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('registers:titleExamplePlaceholder')} required />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>{t('registers:referenceNoLabel')}</Label>
              <Input value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder={t('registers:refNoPlaceholder')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('registers:revisionColumn')}</Label>
              <Input value={revision} onChange={(e) => setRevision(e.target.value)} placeholder={t('registers:revAPlaceholder')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('common:type')}</Label>
              <Select value={type} onValueChange={(v) => setType(v as TransmittalType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.keys(TYPE_LABEL_KEY).map((k) => <SelectItem key={k} value={k}>{t(TYPE_LABEL_KEY[k as TransmittalType])}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5 col-span-1">
              <Label>{t('registers:sentToLabel')}</Label>
              <Input value={sentTo} onChange={(e) => setSentTo(e.target.value)} placeholder={t('registers:clientRecipientPlaceholder')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('registers:dateSentLabel')}</Label>
              <DatePicker date={sentDate} setDate={setSentDate} placeholder={t('registers:pickDate')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('common:status')}</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as TransmittalStatus)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.keys(STATUS_CONFIG).map((k) => <SelectItem key={k} value={k}>{t(STATUS_CONFIG[k as TransmittalStatus].labelKey)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          {projectRfis.length > 0 && (
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5"><Link2 className="h-3.5 w-3.5" />{t('registers:linkedRfiOptional')}</Label>
              <Select value={linkedRfiId || '__none__'} onValueChange={(v) => setLinkedRfiId(v === '__none__' ? '' : v)}>
                <SelectTrigger><SelectValue placeholder={t('common:none')} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t('common:none')}</SelectItem>
                  {projectRfis.map((r) => <SelectItem key={r.id} value={r.id}>{r.rfiNo}{r.subject ? ` — ${r.subject}` : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label>{t('registers:notesDescriptionLabel')}</Label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder={t('registers:additionalNotesPlaceholder')} />
          </div>

          {/* Drawing Register — shown when type is 'drawings' */}
          {type === 'drawings' && (
            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-1.5"><Layers className="h-3.5 w-3.5" />{t('registers:drawingRegisterHeading')}</Label>
                <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs"
                  onClick={() => setDrawings((d) => [...d, { ...EMPTY_DRAWING_ROW }])}>
                  <PlusCircle className="h-3.5 w-3.5" />{t('registers:addRowButton')}
                </Button>
              </div>
              <div className="rounded-md border overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50">
                      <tr>
                        {[t('registers:drawingNoColumn'), t('registers:revColumn'), t('common:title'), t('registers:discColumn'), t('common:status'), t('common:date'), t('registers:preparedByColumn'), t('registers:remarksColumn'), ''].map((h) => (
                          <th key={h} className="text-left px-2 py-1.5 font-medium text-muted-foreground whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {drawings.map((row, i) => (
                        <tr key={i} className="border-t hover:bg-muted/20">
                          <td className="px-1 py-1">
                            <Input value={row.drawingNo} onChange={(e) => updateDrawing(i, 'drawingNo', e.target.value)}
                              className="h-6 text-xs px-1 font-mono" placeholder="A-101" />
                          </td>
                          <td className="px-1 py-1 w-14">
                            <Input value={row.rev} onChange={(e) => updateDrawing(i, 'rev', e.target.value)}
                              className="h-6 text-xs px-1 w-12" placeholder="P1" />
                          </td>
                          <td className="px-1 py-1 min-w-[140px]">
                            <Input value={row.title} onChange={(e) => updateDrawing(i, 'title', e.target.value)}
                              className="h-6 text-xs px-1" placeholder={t('registers:drawingTitlePlaceholder')} />
                          </td>
                          <td className="px-1 py-1 w-16">
                            <select value={row.discipline}
                              onChange={(e) => updateDrawing(i, 'discipline', e.target.value)}
                              className="h-6 w-full text-xs border border-input rounded bg-background px-1">
                              <option value="">—</option>
                              {DISCIPLINES.map((d) => <option key={d} value={d}>{d}</option>)}
                            </select>
                          </td>
                          <td className="px-1 py-1 w-16">
                            <select value={row.status}
                              onChange={(e) => updateDrawing(i, 'status', e.target.value)}
                              className="h-6 w-full text-xs border border-input rounded bg-background px-1">
                              <option value="">—</option>
                              {DRAWING_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                            </select>
                          </td>
                          <td className="px-1 py-1 w-24">
                            <Input value={row.date} onChange={(e) => updateDrawing(i, 'date', e.target.value)}
                              className="h-6 text-xs px-1" placeholder="DD/MM/YY" />
                          </td>
                          <td className="px-1 py-1 min-w-[100px]">
                            <Input value={row.preparedBy} onChange={(e) => updateDrawing(i, 'preparedBy', e.target.value)}
                              className="h-6 text-xs px-1" placeholder={t('registers:initialsPlaceholder')} />
                          </td>
                          <td className="px-1 py-1 min-w-[100px]">
                            <Input value={row.remarks} onChange={(e) => updateDrawing(i, 'remarks', e.target.value)}
                              className="h-6 text-xs px-1" placeholder={t('registers:remarksColumn')} />
                          </td>
                          <td className="px-1 py-1 w-6">
                            <button type="button" onClick={() => setDrawings((d) => d.filter((_, idx) => idx !== i))}
                              className="text-muted-foreground hover:text-destructive transition-colors">
                              <X className="h-3 w-3" />
                            </button>
                          </td>
                        </tr>
                      ))}
                      {drawings.length === 0 && (
                        <tr><td colSpan={9} className="text-center py-4 text-muted-foreground text-xs">{t('registers:noDrawingsAddedYet')}</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">{t('registers:disciplineStatusLegend')}</p>
            </div>
          )}

          <DialogFooter className="mt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('common:cancel')}</Button>
            <Button type="submit" disabled={loading || !title.trim() || !projectId}>
              {loading ? t('common:saving') : initial ? t('registers:saveChanges') : t('registers:createTransmittalButton')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Detail Dialog ─────────────────────────────────────────────────────────────

function TField({ label, value, block }: { label: string; value?: string | null; block?: boolean }) {
  if (!value) return null;
  return (
    <div className={block ? 'col-span-2' : ''}>
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">{label}</div>
      <div className={`text-sm${block ? ' whitespace-pre-wrap' : ''}`}>{value}</div>
    </div>
  );
}

interface TransmittalDetailProps {
  transmittal: Transmittal | null;
  onClose: () => void;
  onEdit: (t: Transmittal) => void;
  onPrint: (t: Transmittal) => void;
}

function TransmittalDetailDialog({ transmittal: tx, onClose, onEdit, onPrint }: TransmittalDetailProps) {
  const { t } = useTranslation(['registers', 'common']);
  if (!tx) return null;
  const sc = statusCfg(tx.status, t);
  const StatusIcon = sc.icon;
  const fmtDate = (ms: number | null) => ms ? formatDate(ms) : '—';
  return (
    <Dialog open={!!tx} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[680px] max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-start justify-between gap-3 pr-6">
            <div className="flex-1 min-w-0">
              <DialogTitle className="leading-snug">{tx.title}</DialogTitle>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${sc.color}`}>
                  <StatusIcon className="h-3 w-3" />{sc.label}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-muted border border-border text-muted-foreground">
                  {t(TYPE_LABEL_KEY[tx.type])}
                </span>
                {tx.drawings.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                    <Layers className="h-3 w-3" />{tx.drawings.length === 1 ? t('registers:drawingCountOne', { n: tx.drawings.length }) : t('registers:drawingCountOther', { n: tx.drawings.length })}
                  </span>
                )}
                {tx.linkedRfiId && (
                  <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300 border border-orange-200 dark:border-orange-800">
                    <Link2 className="h-3 w-3" />{t('registers:linkedRfi')}
                  </span>
                )}
              </div>
            </div>
            <div className="flex gap-1.5 shrink-0">
              <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => onPrint(tx)}>
                <Printer className="h-3.5 w-3.5" />{t('registers:printButton')}
              </Button>
              <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => { onEdit(tx); onClose(); }}>
                <Edit2 className="h-3.5 w-3.5" />{t('common:edit')}
              </Button>
            </div>
          </div>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 py-2">
          <TField label={t('registers:referenceNoLabel')} value={tx.refNo} />
          <TField label={t('registers:revisionColumn')} value={tx.revision} />
          <TField label={t('registers:sentToLabel')} value={tx.sentTo} />
          <TField label={t('registers:dateSentLabel')} value={fmtDate(tx.sentDate)} />
          <TField label={t('common:project')} value={tx.projectName || tx.projectId} />
          {tx.linkedRfiId && <TField label={t('registers:linkedRfi')} value={tx.linkedRfiId} />}
          <TField label={t('registers:descriptionNotesLabel')} value={tx.description} block />
        </div>
        {tx.drawings.length > 0 && (
          <div className="mt-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2 flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5" />{t('registers:drawingRegisterHeading')}
            </div>
            <div className="overflow-x-auto rounded border">
              <table className="w-full text-xs">
                <thead className="bg-muted/50">
                  <tr>
                    {[t('registers:drawingNoColumn'), t('registers:revColumn'), t('common:title'), t('registers:discColumn'), t('common:status'), t('common:date'), t('registers:preparedByColumn'), t('registers:remarksColumn')].map((h) => (
                      <th key={h} className="text-left px-2 py-1.5 font-medium text-muted-foreground whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tx.drawings.map((d, i) => (
                    <tr key={i} className="border-t hover:bg-muted/20">
                      <td className="px-2 py-1.5 font-mono font-semibold">{d.drawingNo || '—'}</td>
                      <td className="px-2 py-1.5">{d.rev || '—'}</td>
                      <td className="px-2 py-1.5">{d.title || '—'}</td>
                      <td className="px-2 py-1.5">{d.discipline || '—'}</td>
                      <td className="px-2 py-1.5 font-semibold">{d.status || '—'}</td>
                      <td className="px-2 py-1.5 whitespace-nowrap">{d.date || '—'}</td>
                      <td className="px-2 py-1.5">{d.preparedBy || '—'}</td>
                      <td className="px-2 py-1.5 text-muted-foreground">{d.remarks || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export function TransmittalRegister({ projectId: lockedProjectId }: { projectId?: string } = {}) {
  const toast = useToast();
  const { t } = useTranslation(['registers', 'common']);
  const [transmittals, setTransmittals] = useState<Transmittal[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Transmittal | null>(null);
  const [deleting, setDeleting] = useState<Transmittal | null>(null);
  const [viewing, setViewing] = useState<Transmittal | null>(null);

  // Filters
  const [projectFilter, setProjectFilter] = useState(lockedProjectId ?? 'all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [staleOnly, setStaleOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [compact, setCompact] = useState(false);
  const [showCols, setShowCols] = useState({ sentTo: true, type: true });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [txList, projList] = await Promise.all([
        tauriAdapter.invoke<any[]>('transmittal:list', {}),
        tauriAdapter.invoke<Project[]>('project:list', {}),
      ]);
      const projs = projList || [];
      setProjects(projs);
      // Map flat table rows to Transmittal interface (drawings is stored as JSON string)
      const tList: Transmittal[] = (txList || []).map((row: any) => ({
        id: row.id,
        title: row.title,
        refNo: row.refNo ?? '',
        revision: row.revision ?? 'Rev A',
        type: (row.type as TransmittalType) ?? 'other',
        sentTo: row.sentTo ?? '',
        sentDate: row.sentDate ?? null,
        status: (row.status as TransmittalStatus) ?? 'draft',
        description: row.description ?? '',
        drawings: (() => { try { return JSON.parse(row.drawings || '[]'); } catch { return []; } })(),
        linkedRfiId: row.linkedRfiId ?? null,
        projectId: row.projectId ?? '',
        projectName: projs.find((p) => p.id === row.projectId)?.name,
        createdAt: row.createdAt ?? Date.now(),
        updatedAt: row.updatedAt ?? Date.now(),
      })).sort((a, b) => b.createdAt - a.createdAt);
      setTransmittals(tList);
    } catch (err) {
      console.error('[TransmittalRegister] load failed:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Initialize filters from URL query params
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.split('?')[1] || '');
    const urlStale = params.get('stale');
    const urlProject = params.get('projectId');
    if (urlStale === 'true') setStaleOnly(true);
    if (urlProject) setProjectFilter(urlProject);
    if (urlStale || urlProject) {
      window.location.hash = '#/transmittals';
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const handler = () => load();
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [load]);

  const handleDelete = async () => {
    if (!deleting) return;
    try {
      await tauriAdapter.invoke('transmittal:delete', deleting.id);
      emitDataChanged({ type: 'transmittal', action: 'delete', id: deleting.id });
      toast.success(t('registers:transmittalDeletedToast'));
      setDeleting(null);
      load();
    } catch (err) {
      toast.error(t('common:deleteFailed'));
    }
  };

  const STALE_MS = 14 * 24 * 60 * 60 * 1000;

  const { parked, showParked } = useProjectVisibility(projects);
  const projectOptionLabel = useProjectOptionLabel();
  const visibility = partitionByProjectVisibility(transmittals, (row) => row.projectId, parked, { showParked, explicitProjectId: projectFilter });
  const inView = visibility.visible;

  const filtered = inView.filter((t) => {
    if (projectFilter !== 'all' && t.projectId !== projectFilter) return false;
    if (statusFilter !== 'all' && t.status !== statusFilter) return false;
    if (typeFilter !== 'all' && t.type !== typeFilter) return false;
    if (staleOnly) {
      if (t.status !== 'sent') return false;
      if (!t.sentDate || t.sentDate >= Date.now() - STALE_MS) return false;
    }
    if (search) {
      const q = search.toLowerCase();
      if (!String(t.title ?? '').toLowerCase().includes(q) &&
          !String(t.refNo ?? '').toLowerCase().includes(q) &&
          !String(t.sentTo ?? '').toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const allSelected = filtered.length > 0 && filtered.every((t) => selectedIds.has(t.id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((t) => t.id)));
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
        tauriAdapter.invoke('transmittal:update', { id, data: { status } })
      );
      emitDataChanged({ type: 'transmittal', action: 'update', id: '' });

      const partial = describePartialFailure(outcome);
      if (partial) {
        toast.error(t('registers:bulkStatusFailed'), partial);
        setSelectedIds(new Set(outcome.failedIds));
      } else {
        toast.success(t('registers:bulkStatusUpdated', { status: statusCfg(status, t).label, n: outcome.succeeded }));
        setSelectedIds(new Set());
      }
      load();
    } finally {
      setBulkDeleting(false);
    }
  };

  // TRANSMITTAL_STATUSES from registerStatus.ts, never a retyped list: a register
  // must not offer a status it cannot render.
  const bulkStatusOptions = TRANSMITTAL_STATUSES.map((s) => ({ value: s, label: statusCfg(s, t).label }));

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      await Promise.all([...selectedIds].map((id) => tauriAdapter.invoke('transmittal:delete', id)));
      emitDataChanged({ type: 'transmittal', action: 'delete', id: '' });
      toast.success(selectedIds.size === 1 ? t('registers:deletedTransmittalCountOne', { n: selectedIds.size }) : t('registers:deletedTransmittalCountOther', { n: selectedIds.size }));
      setSelectedIds(new Set());
      load();
    } catch (err) {
      toast.error(t('registers:bulkDeleteTransmittalFailed'));
    } finally {
      setBulkDeleting(false);
    }
  };

  const hasFilters = projectFilter !== 'all' || statusFilter !== 'all' || typeFilter !== 'all' || staleOnly || !!search;

  // Status summary counts
  const counts = Object.fromEntries(
    (['draft','sent','under_review','approved','rejected','superseded'] as TransmittalStatus[]).map((s) => [s, inView.filter((t) => t.status === s).length])
  ) as Record<TransmittalStatus, number>;

  const defaultProjectId = lockedProjectId ?? projects.find((p) => p.status === 'active')?.id;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b shrink-0">
        <div className="flex items-center gap-3">
          <Package className="h-5 w-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold">{t('registers:transmittalRegisterTitle')}</h1>
            <p className="text-xs text-muted-foreground">{t('registers:transmittalRegisterSubtitle')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 border rounded-md p-0.5">
            <Button
              variant={compact ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setCompact((v) => !v)}
              title={t('registers:compactRowsTooltip')}
            >
              <AlignJustify className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant={showCols.type ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setShowCols((s) => ({ ...s, type: !s.type }))}
              title={t('registers:toggleTypeColumnTooltip')}
            >
              {t('common:type')}
            </Button>
            <Button
              variant={showCols.sentTo ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setShowCols((s) => ({ ...s, sentTo: !s.sentTo }))}
              title={t('registers:toggleSentToColumn')}
            >
              {t('registers:toColumnShort')}
            </Button>
          </div>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const pName = lockedProjectId
              ? projects.find(p => p.id === lockedProjectId)?.name
              : projectFilter !== 'all'
                ? projects.find(p => p.id === projectFilter)?.name
                : t('registers:allProjects');
            const ok = printTransmittalsReport(filtered, pName || t('registers:allProjects'), t);
            if (ok) toast.success(t('registers:reportSentToPrinter')); else toast.error(t('registers:printDialogFailed'));
          }} disabled={filtered.length === 0}>
            <Printer className="h-3.5 w-3.5" />{t('registers:reportButton')}
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const ok = exportTransmittalsToCSV(filtered, t);
            if (ok) toast.success(filtered.length === 1 ? t('registers:exportedTransmittalsToCsvOne', { n: filtered.length }) : t('registers:exportedTransmittalsToCsvOther', { n: filtered.length })); else toast.error(t('registers:csvExportFailed'));
          }} disabled={filtered.length === 0}>
            <Download className="h-3.5 w-3.5" />CSV
          </Button>
          <Button onClick={() => { setEditing(null); setFormOpen(true); }} size="sm" className="gap-1.5">
            <Plus className="h-4 w-4" />{t('registers:newTransmittalButton')}
          </Button>
        </div>
      </div>

      {/* Status summary strip */}
      <div className="flex gap-3 px-6 py-3 border-b bg-muted/30 shrink-0 overflow-x-auto">
        {(['draft','sent','under_review','approved','rejected'] as TransmittalStatus[]).map((s) => {
          const cfg = STATUS_CONFIG[s];
          const Icon = cfg.icon;
          return (
            <button
              key={s}
              onClick={() => { setStatusFilter(statusFilter === s ? 'all' : s); setSelectedIds(new Set()); }}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border transition-all ${statusFilter === s ? 'ring-2 ring-primary' : ''} ${cfg.color}`}
            >
              <Icon className="h-3 w-3" />
              {t(cfg.labelKey)}
              <span className="font-bold ml-0.5">{counts[s] || 0}</span>
            </button>
          );
        })}
        <span className="ml-auto text-xs text-muted-foreground self-center">{t('registers:totalCount', { n: inView.length })}</span>
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-2 px-6 py-2 border-b shrink-0 flex-wrap">
        <Filter className="h-3.5 w-3.5 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => { setSearch(e.target.value); setSelectedIds(new Set()); }}
          placeholder={t('registers:transmittalSearchPlaceholder')}
          className="h-7 w-52 text-sm"
        />
        {!lockedProjectId && (
          <Select value={projectFilter} onValueChange={(v) => { setProjectFilter(v); setSelectedIds(new Set()); }}>
            <SelectTrigger className="h-7 w-40 text-xs"><SelectValue placeholder={t('registers:allProjects')} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('registers:allProjects')}</SelectItem>
              {projects.map((p) => <SelectItem key={p.id} value={p.id}>{projectOptionLabel(p)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); setSelectedIds(new Set()); }}>
          <SelectTrigger className="h-7 w-44 text-xs"><SelectValue placeholder={t('registers:allTypes')} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('registers:allTypes')}</SelectItem>
            {Object.keys(TYPE_LABEL_KEY).map((k) => <SelectItem key={k} value={k}>{t(TYPE_LABEL_KEY[k as TransmittalType])}</SelectItem>)}
          </SelectContent>
        </Select>
        {staleOnly && (
          <button
            onClick={() => setStaleOnly(false)}
            className="flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300 border border-teal-300 dark:border-teal-700"
          >
            {t('registers:staleBadge')} <X className="h-2.5 w-2.5" />
          </button>
        )}
        {hasFilters && (
          <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => { setProjectFilter('all'); setStatusFilter('all'); setTypeFilter('all'); setStaleOnly(false); setSearch(''); setSelectedIds(new Set()); }}>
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
            <Package className="h-10 w-10 opacity-30" />
            <p className="text-sm">{hasFilters || visibility.hiddenCount > 0 ? t('registers:noTransmittalsMatchFilters') : t('registers:noTransmittalsYet')}</p>
            {!hasFilters && visibility.hiddenCount === 0 && <Button size="sm" onClick={() => { setEditing(null); setFormOpen(true); }}>{t('registers:newTransmittalButton')}</Button>}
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
                  <input type="checkbox" className="rounded border-border" checked={allSelected} onChange={toggleSelectAll} aria-label={t('registers:selectAllAria')} />
                </th>
                <th className="text-left px-4 py-2 w-28">{t('registers:refRevColumn')}</th>
                <th className="text-left px-4 py-2">{t('common:title')}</th>
                {showCols.type && <th className="text-left px-4 py-2 w-36">{t('common:type')}</th>}
                {showCols.sentTo && <th className="text-left px-4 py-2 w-40">{t('registers:sentToLabel')}</th>}
                <th className="text-left px-4 py-2 w-28">{t('registers:dateSentLabel')}</th>
                <th className="text-left px-4 py-2 w-36">{t('common:status')}</th>
                <th className="px-4 py-2 w-20"></th>
              </tr>
            </thead>
            <tbody>
              <AnimatePresence initial={false}>
                {filtered.map((tx) => {
                  const sc = statusCfg(tx.status, t);
                  const StatusIcon = sc.icon;
                  const hasDrawings = tx.type === 'drawings' && tx.drawings && tx.drawings.length > 0;
                  return (
                    <Fragment key={tx.id}>
                      <motion.tr
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="border-b hover:bg-muted/40 transition-colors group cursor-pointer"
                        onClick={() => setViewing(tx)}
                      >
                        <td className="w-8 px-2" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            className="rounded border-border"
                            checked={selectedIds.has(tx.id)}
                            onChange={(e) => {
                              const next = new Set(selectedIds);
                              e.target.checked ? next.add(tx.id) : next.delete(tx.id);
                              setSelectedIds(next);
                            }}
                          />
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <div className="font-mono text-xs font-semibold">{tx.refNo || '—'}</div>
                          {!compact && <div className="text-xs text-muted-foreground">{tx.revision}</div>}
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <div className="font-medium line-clamp-1 flex items-center gap-1.5">
                            {tx.title}
                            {hasDrawings && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300 px-1.5 py-0.5 text-xs font-medium">
                                <Layers className="h-2.5 w-2.5" />{tx.drawings.length}
                              </span>
                            )}
                            {tx.linkedRfiId && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300 px-1.5 py-0.5 text-xs font-medium">
                                <Link2 className="h-2.5 w-2.5" />RFI
                              </span>
                            )}
                          </div>
                          {!compact && tx.projectName && <div className="text-xs text-muted-foreground">{tx.projectName}</div>}
                        </td>
                        {showCols.type && <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'} text-xs text-muted-foreground`}>{t(TYPE_LABEL_KEY[tx.type])}</td>}
                        {showCols.sentTo && <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'} text-xs`}>{tx.sentTo || '—'}</td>}
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'} text-xs text-muted-foreground`}>
                          {tx.sentDate ? formatDate(tx.sentDate) : '—'}
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${sc.color}`}>
                            <StatusIcon className="h-3 w-3" />{sc.label}
                          </span>
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <Button variant="ghost" size="icon" className="h-6 w-6" title={t('registers:printButton')} onClick={(e) => { e.stopPropagation(); printTransmittal(tx, t); }}>
                              <Printer className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={(e) => { e.stopPropagation(); setEditing(tx); setFormOpen(true); }}>
                              <Edit2 className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive hover:text-destructive" onClick={(e) => { e.stopPropagation(); setDeleting(tx); }}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </motion.tr>
                    </Fragment>
                  );
                })}
              </AnimatePresence>
            </tbody>
          </table>
          </>
        )}
      </div>

      <TransmittalDetailDialog
        transmittal={viewing}
        onClose={() => setViewing(null)}
        onEdit={(tx) => { setEditing(tx); setFormOpen(true); setViewing(null); }}
        onPrint={(tx) => printTransmittal(tx, t)}
      />

      <TransmittalForm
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
        title={t('registers:deleteTransmittalTitle')}
        description={t('registers:deleteTransmittalConfirmDescription', { title: deleting?.title })}
        confirmText={t('common:delete')}
        variant="destructive"
        onConfirm={handleDelete}
      />
    </div>
  );
}
