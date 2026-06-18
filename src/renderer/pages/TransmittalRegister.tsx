import { useState, useEffect, useCallback, Fragment } from 'react';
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

const STATUS_CONFIG: Record<TransmittalStatus, { label: string; color: string; icon: React.ComponentType<any> }> = {
  draft:        { label: 'Draft',        color: 'bg-muted text-muted-foreground border-border',                icon: FileText },
  sent:         { label: 'Sent',         color: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',    icon: Send },
  under_review: { label: 'Under Review', color: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300', icon: Clock },
  approved:     { label: 'Approved',     color: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300',  icon: CheckCircle2 },
  rejected:     { label: 'Rejected',     color: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300',         icon: XCircle },
  superseded:   { label: 'Superseded',   color: 'bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-300', icon: RotateCcw },
  cancelled:    { label: 'Cancelled',    color: 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400',     icon: X },
};

// Safe accessor — a transmittal whose status isn't in STATUS_CONFIG (legacy/dirty data)
// must NOT crash the page. Falls back to a neutral chip showing the raw status string.
function statusCfg(status: string): { label: string; color: string; icon: React.ComponentType<any> } {
  return STATUS_CONFIG[status as TransmittalStatus]
    ?? { label: status || 'Unknown', color: 'bg-muted text-muted-foreground border-border', icon: FileText };
}

const TYPE_LABELS: Record<TransmittalType, string> = {
  drawings:      'Drawing Package',
  cost_proposal: 'Cost Proposal',
  boq:           'Bill of Quantities',
  specification: 'Specification',
  rfi_response:  'RFI Response',
  report:        'Report',
  contract:      'Contract Document',
  other:         'Other',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

const EMPTY_DRAWING_ROW: DrawingRow = {
  drawingNo: '', rev: '', title: '', discipline: '', status: '', date: '', preparedBy: '', remarks: '',
};

const DISCIPLINES = ['A', 'S', 'M', 'E', 'C', 'P', 'L', 'F', 'ID', 'LA', 'OT'];
const DRAWING_STATUSES = ['IFC', 'IFR', 'IFT', 'IFB', 'P', 'S', 'H', 'WIP'];

// ── CSV Export ────────────────────────────────────────────────────────────────

function exportTransmittalsToCSV(transmittals: Transmittal[]): boolean {
  const headers = ['Ref No.', 'Title', 'Revision', 'Type', 'Sent To', 'Date Sent', 'Status', 'Project', 'Linked RFI', 'Drawing Count', 'Description'];
  const rows = transmittals.map(t => [
    t.refNo, t.title, t.revision, TYPE_LABELS[t.type], String(t.sentTo ?? ''),
    t.sentDate ? new Date(t.sentDate).toLocaleDateString('en-GB') : '',
    statusCfg(t.status).label, t.projectName || t.projectId, t.linkedRfiId || '',
    String(t.drawings?.length || 0), t.description,
  ]);
  return downloadCSV(headers, rows, `transmittal-register-${new Date().toISOString().slice(0, 10)}.csv`);
}

// ── Print Report ──────────────────────────────────────────────────────────────

function printTransmittalsReport(transmittals: Transmittal[], projectName = 'All Projects'): boolean {
  const fmtDate = (ms: number | null) => ms ? new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  const now = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' });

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
  const tableRows = transmittals.map((t, i) => `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
      <td style="font-weight:700;font-family:monospace;color:#0f172a;white-space:nowrap">${t.refNo || '—'}</td>
      <td style="color:#64748b;font-size:8pt">${t.revision}</td>
      <td style="font-weight:600;color:#0f172a">${t.title}</td>
      <td style="color:#475569;font-size:8.5pt">${TYPE_LABELS[t.type]}</td>
      <td style="color:#475569">${String(t.sentTo ?? '') || '—'}</td>
      <td style="color:#64748b;white-space:nowrap">${fmtDate(t.sentDate)}</td>
      <td>
        <span style="display:inline-block;padding:2px 8px;border-radius:99px;font-size:7.5pt;font-weight:700;
          background:${statusBg[t.status]};color:${statusColors[t.status]};
          border:1px solid ${statusColors[t.status]}40">
          ${statusCfg(t.status).label}
        </span>
      </td>
      <td style="text-align:center;color:${t.drawings.length > 0 ? '#3b82f6' : '#94a3b8'};font-weight:${t.drawings.length > 0 ? '700' : '400'}">
        ${t.drawings.length > 0 ? t.drawings.length : '—'}
      </td>
      <td style="font-size:8pt;color:#64748b;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${t.description || ''}</td>
    </tr>
  `).join('');

  // Per-transmittal drawing register sections
  const drawingSections = transmittals
    .filter(t => t.drawings.length > 0)
    .map(t => `
      <div class="drawing-section">
        <div class="drawing-header">
          <span class="drawing-ref">${t.refNo || '—'}</span>
          <span class="drawing-title">${t.title}</span>
          <span class="drawing-meta">${t.drawings.length} drawing${t.drawings.length !== 1 ? 's' : ''} &nbsp;·&nbsp; Sent to: ${String(t.sentTo ?? '') || '—'} &nbsp;·&nbsp; ${fmtDate(t.sentDate)}</span>
        </div>
        <table class="drawing-table">
          <thead><tr>
            <th style="width:90px">Drawing No.</th>
            <th style="width:40px">Rev</th>
            <th>Title</th>
            <th style="width:45px;text-align:center">Disc.</th>
            <th style="width:45px;text-align:center">Status</th>
            <th style="width:70px">Date</th>
            <th style="width:80px">Prepared By</th>
            <th>Remarks</th>
          </tr></thead>
          <tbody>
            ${t.drawings.map((d, i) => `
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
<title>Transmittal Register — ${projectName}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4 landscape;margin:12mm 14mm}
  body{font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:9.5pt;color:#1e293b;background:#fff}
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
    <div class="report-title">Transmittal Register</div>
    <div class="report-sub">${projectName}</div>
  </div>
  <div class="report-date">Generated ${now}<br>${transmittals.length} transmittal${transmittals.length !== 1 ? 's' : ''}</div>
</div>

<div class="stats">
  <div class="stat"><div class="stat-val">${summary.total}</div><div class="stat-lbl">Total</div></div>
  <div class="stat"><div class="stat-val" style="color:#3b82f6">${summary.sent}</div><div class="stat-lbl">In Transit</div></div>
  <div class="stat" style="background:#f0fdf4;border-color:#bbf7d0"><div class="stat-val" style="color:#16a34a">${summary.approved}</div><div class="stat-lbl">Approved</div></div>
  <div class="stat" style="background:#eff6ff;border-color:#bfdbfe"><div class="stat-val" style="color:#2563eb">${summary.withDrawings}</div><div class="stat-lbl">With Drawings</div></div>
  <div class="stat" style="background:#f0f9ff;border-color:#bae6fd"><div class="stat-val" style="color:#0284c7">${summary.totalDrawings}</div><div class="stat-lbl">Total Drawings</div></div>
</div>

<div class="section-title">Register Summary</div>
<table>
  <thead><tr>
    <th style="width:80px">Ref No.</th>
    <th style="width:35px">Rev</th>
    <th>Title</th>
    <th style="width:100px">Type</th>
    <th style="width:120px">Sent To</th>
    <th style="width:75px">Date Sent</th>
    <th style="width:90px">Status</th>
    <th style="width:50px;text-align:center">Dwgs</th>
    <th>Description / Notes</th>
  </tr></thead>
  <tbody>${tableRows || '<tr><td colspan="9" style="text-align:center;color:#94a3b8;font-style:italic;padding:16px">No transmittals.</td></tr>'}</tbody>
</table>

${drawingSections ? `
  <div class="page-break"></div>
  <div class="section-title" style="margin-top:0">Drawing Registers</div>
  ${drawingSections}
` : ''}

<div class="footer">
  <span>Transmittal Register — ${projectName}</span>
  <span>GunnarsNotebook · ${now}</span>
</div>

</body></html>`;

  return printHtmlReport(html);
}

function printTransmittal(t: Transmittal) {
  const rows = t.drawings.length > 0 ? `
    <h3 style="margin:16px 0 8px">Drawing Register</h3>
    <table border="1" cellpadding="4" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:11px">
      <thead><tr style="background:#eee">${['Drawing No.','Rev','Title','Disc.','Status','Date','Prepared By','Remarks'].map(h=>`<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${t.drawings.map(d=>`<tr><td>${d.drawingNo}</td><td>${d.rev}</td><td>${d.title}</td><td>${d.discipline}</td><td>${d.status}</td><td>${d.date}</td><td>${d.preparedBy}</td><td>${d.remarks}</td></tr>`).join('')}</tbody>
    </table>` : '';
  const html = `<!DOCTYPE html><html><head><title>${t.title}</title>
    <style>body{font-family:Arial,sans-serif;font-size:12px;padding:20px}h1{font-size:18px}h2{font-size:14px;margin-top:12px}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px 8px}@media print{body{padding:0}}</style>
    </head><body>
    <h1>${t.title}</h1>
    <table border="1" cellpadding="4" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:12px">
      <tr><th>Ref No.</th><td>${t.refNo || '—'}</td><th>Revision</th><td>${t.revision}</td><th>Type</th><td>${TYPE_LABELS[t.type]}</td></tr>
      <tr><th>Sent To</th><td>${t.sentTo || '—'}</td><th>Date Sent</th><td>${t.sentDate ? new Date(t.sentDate).toLocaleDateString() : '—'}</td><th>Status</th><td>${statusCfg(t.status).label}</td></tr>
      ${t.linkedRfiId ? `<tr><th>Linked RFI</th><td colspan="5">${t.linkedRfiId}</td></tr>` : ''}
    </table>
    ${t.description ? `<p>${t.description}</p>` : ''}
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
        toast.success('Transmittal updated');
      } else {
        const tx = await tauriAdapter.invoke<any>('transmittal:create', { data: payload });
        if (tx) emitDataChanged({ type: 'transmittal', action: 'create', id: tx.id });
        toast.success('Transmittal created');
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      console.error('[TransmittalForm] save failed:', err);
      toast.error('Failed to save transmittal');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[780px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initial ? 'Edit Transmittal' : 'New Transmittal'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid gap-3 py-2">
          <div className="grid gap-1.5">
            <Label>Project</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger><SelectValue placeholder="Select project" /></SelectTrigger>
              <SelectContent>
                {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label>Document / Package Title *</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Drawing Package — Structure Rev B" required />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>Reference No.</Label>
              <Input value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder="TRN-001" />
            </div>
            <div className="grid gap-1.5">
              <Label>Revision</Label>
              <Input value={revision} onChange={(e) => setRevision(e.target.value)} placeholder="Rev A" />
            </div>
            <div className="grid gap-1.5">
              <Label>Type</Label>
              <Select value={type} onValueChange={(v) => setType(v as TransmittalType)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(TYPE_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5 col-span-1">
              <Label>Sent To</Label>
              <Input value={sentTo} onChange={(e) => setSentTo(e.target.value)} placeholder="Client / Recipient" />
            </div>
            <div className="grid gap-1.5">
              <Label>Date Sent</Label>
              <DatePicker date={sentDate} setDate={setSentDate} placeholder="Pick date" />
            </div>
            <div className="grid gap-1.5">
              <Label>Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as TransmittalStatus)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS_CONFIG).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          {projectRfis.length > 0 && (
            <div className="grid gap-1.5">
              <Label className="flex items-center gap-1.5"><Link2 className="h-3.5 w-3.5" />Linked RFI (optional)</Label>
              <Select value={linkedRfiId || '__none__'} onValueChange={(v) => setLinkedRfiId(v === '__none__' ? '' : v)}>
                <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">None</SelectItem>
                  {projectRfis.map((r) => <SelectItem key={r.id} value={r.id}>{r.rfiNo}{r.subject ? ` — ${r.subject}` : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label>Notes / Description</Label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="Additional notes about this submission…" />
          </div>

          {/* Drawing Register — shown when type is 'drawings' */}
          {type === 'drawings' && (
            <div className="grid gap-2">
              <div className="flex items-center justify-between">
                <Label className="flex items-center gap-1.5"><Layers className="h-3.5 w-3.5" />Drawing Register</Label>
                <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs"
                  onClick={() => setDrawings((d) => [...d, { ...EMPTY_DRAWING_ROW }])}>
                  <PlusCircle className="h-3.5 w-3.5" />Add Row
                </Button>
              </div>
              <div className="rounded-md border overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50">
                      <tr>
                        {['Drawing No.', 'Rev', 'Title', 'Disc.', 'Status', 'Date', 'Prepared By', 'Remarks', ''].map((h) => (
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
                              className="h-6 text-xs px-1" placeholder="Drawing title" />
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
                              className="h-6 text-xs px-1" placeholder="Initials" />
                          </td>
                          <td className="px-1 py-1 min-w-[100px]">
                            <Input value={row.remarks} onChange={(e) => updateDrawing(i, 'remarks', e.target.value)}
                              className="h-6 text-xs px-1" placeholder="Remarks" />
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
                        <tr><td colSpan={9} className="text-center py-4 text-muted-foreground text-xs">No drawings added yet.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">Disc: A=Arch S=Struct M=Mech E=Elec C=Civil P=Plumb L=Land F=Fire | Status: IFC IFR IFT IFB P=Preliminary S=Superseded H=Hold</p>
            </div>
          )}

          <DialogFooter className="mt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={loading || !title.trim() || !projectId}>
              {loading ? 'Saving…' : initial ? 'Save Changes' : 'Create Transmittal'}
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

function TransmittalDetailDialog({ transmittal: t, onClose, onEdit, onPrint }: TransmittalDetailProps) {
  if (!t) return null;
  const sc = statusCfg(t.status);
  const StatusIcon = sc.icon;
  const fmtDate = (ms: number | null) => ms ? new Date(ms).toLocaleDateString() : '—';
  return (
    <Dialog open={!!t} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[680px] max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-start justify-between gap-3 pr-6">
            <div className="flex-1 min-w-0">
              <DialogTitle className="leading-snug">{t.title}</DialogTitle>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${sc.color}`}>
                  <StatusIcon className="h-3 w-3" />{sc.label}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-muted border border-border text-muted-foreground">
                  {TYPE_LABELS[t.type]}
                </span>
                {t.drawings.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                    <Layers className="h-3 w-3" />{t.drawings.length} drawing{t.drawings.length !== 1 ? 's' : ''}
                  </span>
                )}
                {t.linkedRfiId && (
                  <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300 border border-orange-200 dark:border-orange-800">
                    <Link2 className="h-3 w-3" />Linked RFI
                  </span>
                )}
              </div>
            </div>
            <div className="flex gap-1.5 shrink-0">
              <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => onPrint(t)}>
                <Printer className="h-3.5 w-3.5" />Print
              </Button>
              <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => { onEdit(t); onClose(); }}>
                <Edit2 className="h-3.5 w-3.5" />Edit
              </Button>
            </div>
          </div>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 py-2">
          <TField label="Reference No." value={t.refNo} />
          <TField label="Revision" value={t.revision} />
          <TField label="Sent To" value={t.sentTo} />
          <TField label="Date Sent" value={fmtDate(t.sentDate)} />
          <TField label="Project" value={t.projectName || t.projectId} />
          {t.linkedRfiId && <TField label="Linked RFI" value={t.linkedRfiId} />}
          <TField label="Description / Notes" value={t.description} block />
        </div>
        {t.drawings.length > 0 && (
          <div className="mt-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2 flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5" />Drawing Register
            </div>
            <div className="overflow-x-auto rounded border">
              <table className="w-full text-xs">
                <thead className="bg-muted/50">
                  <tr>
                    {['Drawing No.', 'Rev', 'Title', 'Disc.', 'Status', 'Date', 'Prepared By', 'Remarks'].map((h) => (
                      <th key={h} className="text-left px-2 py-1.5 font-medium text-muted-foreground whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.drawings.map((d, i) => (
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
      toast.success('Transmittal deleted');
      setDeleting(null);
      load();
    } catch (err) {
      toast.error('Failed to delete');
    }
  };

  const STALE_MS = 14 * 24 * 60 * 60 * 1000;

  const filtered = transmittals.filter((t) => {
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

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      await Promise.all([...selectedIds].map((id) => tauriAdapter.invoke('transmittal:delete', id)));
      emitDataChanged({ type: 'transmittal', action: 'delete', id: '' });
      toast.success(`Deleted ${selectedIds.size} transmittal${selectedIds.size !== 1 ? 's' : ''}`);
      setSelectedIds(new Set());
      load();
    } catch (err) {
      toast.error('Failed to delete selected transmittals');
    } finally {
      setBulkDeleting(false);
    }
  };

  const hasFilters = projectFilter !== 'all' || statusFilter !== 'all' || typeFilter !== 'all' || staleOnly || !!search;

  // Status summary counts
  const counts = Object.fromEntries(
    (['draft','sent','under_review','approved','rejected','superseded'] as TransmittalStatus[]).map((s) => [s, transmittals.filter((t) => t.status === s).length])
  ) as Record<TransmittalStatus, number>;

  const defaultProjectId = lockedProjectId ?? projects.find((p) => p.status === 'active')?.id;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b shrink-0">
        <div className="flex items-center gap-3">
          <Package className="h-5 w-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold">Transmittal Register</h1>
            <p className="text-xs text-muted-foreground">Track all document packages sent to clients</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 border rounded-md p-0.5">
            <Button
              variant={compact ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setCompact((v) => !v)}
              title="Compact rows"
            >
              <AlignJustify className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant={showCols.type ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setShowCols((s) => ({ ...s, type: !s.type }))}
              title="Toggle Type column"
            >
              Type
            </Button>
            <Button
              variant={showCols.sentTo ? 'secondary' : 'ghost'}
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setShowCols((s) => ({ ...s, sentTo: !s.sentTo }))}
              title="Toggle Sent To column"
            >
              To
            </Button>
          </div>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const pName = lockedProjectId
              ? projects.find(p => p.id === lockedProjectId)?.name
              : projectFilter !== 'all'
                ? projects.find(p => p.id === projectFilter)?.name
                : 'All Projects';
            const ok = printTransmittalsReport(filtered, pName);
            if (ok) toast.success('Report sent to printer'); else toast.error('Could not open print dialog');
          }} disabled={filtered.length === 0}>
            <Printer className="h-3.5 w-3.5" />Report
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => {
            const ok = exportTransmittalsToCSV(filtered);
            if (ok) toast.success(`Exported ${filtered.length} transmittal${filtered.length !== 1 ? 's' : ''} to CSV`); else toast.error('CSV export failed');
          }} disabled={filtered.length === 0}>
            <Download className="h-3.5 w-3.5" />CSV
          </Button>
          <Button onClick={() => { setEditing(null); setFormOpen(true); }} size="sm" className="gap-1.5">
            <Plus className="h-4 w-4" />New Transmittal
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
              {cfg.label}
              <span className="font-bold ml-0.5">{counts[s] || 0}</span>
            </button>
          );
        })}
        <span className="ml-auto text-xs text-muted-foreground self-center">{transmittals.length} total</span>
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-2 px-6 py-2 border-b shrink-0 flex-wrap">
        <Filter className="h-3.5 w-3.5 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => { setSearch(e.target.value); setSelectedIds(new Set()); }}
          placeholder="Search title, ref, recipient…"
          className="h-7 w-52 text-sm"
        />
        {!lockedProjectId && (
          <Select value={projectFilter} onValueChange={(v) => { setProjectFilter(v); setSelectedIds(new Set()); }}>
            <SelectTrigger className="h-7 w-40 text-xs"><SelectValue placeholder="All Projects" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Projects</SelectItem>
              {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); setSelectedIds(new Set()); }}>
          <SelectTrigger className="h-7 w-44 text-xs"><SelectValue placeholder="All Types" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Types</SelectItem>
            {Object.entries(TYPE_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
        {staleOnly && (
          <button
            onClick={() => setStaleOnly(false)}
            className="flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300 border border-teal-300 dark:border-teal-700"
          >
            Stale (14d+) <X className="h-2.5 w-2.5" />
          </button>
        )}
        {hasFilters && (
          <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => { setProjectFilter('all'); setStatusFilter('all'); setTypeFilter('all'); setStaleOnly(false); setSearch(''); setSelectedIds(new Set()); }}>
            <X className="h-3 w-3" />Clear
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{filtered.length} of {transmittals.length}</span>
      </div>

      {/* Table */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-60 gap-3 text-muted-foreground">
            <Package className="h-10 w-10 opacity-30" />
            <p className="text-sm">{hasFilters ? 'No transmittals match your filters.' : 'No transmittals yet. Create your first one.'}</p>
            {!hasFilters && <Button size="sm" onClick={() => { setEditing(null); setFormOpen(true); }}>New Transmittal</Button>}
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
                <th className="text-left px-4 py-2 w-28">Ref / Rev</th>
                <th className="text-left px-4 py-2">Title</th>
                {showCols.type && <th className="text-left px-4 py-2 w-36">Type</th>}
                {showCols.sentTo && <th className="text-left px-4 py-2 w-40">Sent To</th>}
                <th className="text-left px-4 py-2 w-28">Date Sent</th>
                <th className="text-left px-4 py-2 w-36">Status</th>
                <th className="px-4 py-2 w-20"></th>
              </tr>
            </thead>
            <tbody>
              <AnimatePresence initial={false}>
                {filtered.map((t) => {
                  const sc = statusCfg(t.status);
                  const StatusIcon = sc.icon;
                  const hasDrawings = t.type === 'drawings' && t.drawings && t.drawings.length > 0;
                  return (
                    <Fragment key={t.id}>
                      <motion.tr
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="border-b hover:bg-muted/40 transition-colors group cursor-pointer"
                        onClick={() => setViewing(t)}
                      >
                        <td className="w-8 px-2" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            className="rounded border-border"
                            checked={selectedIds.has(t.id)}
                            onChange={(e) => {
                              const next = new Set(selectedIds);
                              e.target.checked ? next.add(t.id) : next.delete(t.id);
                              setSelectedIds(next);
                            }}
                          />
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <div className="font-mono text-xs font-semibold">{t.refNo || '—'}</div>
                          {!compact && <div className="text-xs text-muted-foreground">{t.revision}</div>}
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <div className="font-medium line-clamp-1 flex items-center gap-1.5">
                            {t.title}
                            {hasDrawings && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300 px-1.5 py-0.5 text-xs font-medium">
                                <Layers className="h-2.5 w-2.5" />{t.drawings.length}
                              </span>
                            )}
                            {t.linkedRfiId && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300 px-1.5 py-0.5 text-xs font-medium">
                                <Link2 className="h-2.5 w-2.5" />RFI
                              </span>
                            )}
                          </div>
                          {!compact && t.projectName && <div className="text-xs text-muted-foreground">{t.projectName}</div>}
                        </td>
                        {showCols.type && <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'} text-xs text-muted-foreground`}>{TYPE_LABELS[t.type]}</td>}
                        {showCols.sentTo && <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'} text-xs`}>{t.sentTo || '—'}</td>}
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'} text-xs text-muted-foreground`}>
                          {t.sentDate ? new Date(t.sentDate).toLocaleDateString() : '—'}
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium border ${sc.color}`}>
                            <StatusIcon className="h-3 w-3" />{sc.label}
                          </span>
                        </td>
                        <td className={`px-4 ${compact ? 'py-1' : 'py-2.5'}`}>
                          <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <Button variant="ghost" size="icon" className="h-6 w-6" title="Print" onClick={(e) => { e.stopPropagation(); printTransmittal(t); }}>
                              <Printer className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={(e) => { e.stopPropagation(); setEditing(t); setFormOpen(true); }}>
                              <Edit2 className="h-3.5 w-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive hover:text-destructive" onClick={(e) => { e.stopPropagation(); setDeleting(t); }}>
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
        onEdit={(t) => { setEditing(t); setFormOpen(true); setViewing(null); }}
        onPrint={printTransmittal}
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
        title="Delete Transmittal"
        description={`Delete "${deleting?.title}"? This cannot be undone.`}
        confirmText="Delete"
        variant="destructive"
        onConfirm={handleDelete}
      />
    </div>
  );
}
