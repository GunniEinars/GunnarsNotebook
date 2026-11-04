/**
 * Tímayfirlit — Hours & Progress Tracker
 *
 * Replaces the old ISK-based Finance Tracker with a pure hours-tracking
 * system aligned with Verkís discipline structure.
 *
 * Tab 1: Verkhlutar  — discipline list, EVM per row, monthly actuals log
 * Tab 2: Samningsáætlun — monthly planning grid (baseline S-curve)
 * Tab 3: Framvinda   — progress chart (planned vs actual per month)
 *
 * AI-assist: "Paste from BC" dialog — user pastes Business Central text,
 * Atlas extracts discipline → hours pairs and pre-fills the log form.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { appError } from '../../store/useLogStore';
import {
  Bar, LineChart, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, ResponsiveContainer, ComposedChart,
} from 'recharts';
import {
  Plus, Trash2, Edit2, Download, Printer, Sparkles, Loader2,
  TrendingUp, TrendingDown, Clock, AlertTriangle, CheckCircle2,
  ChevronDown, ChevronRight, X,
} from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { useToast } from '../ui/toast';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../ui/dialog';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { emitDataChanged, DATA_CHANGED_EVENT } from '../../lib/toolExecutor';
import { printHtmlReport, downloadCSV } from '../../lib/exportUtils';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from '../../lib/featureCloudConsent';
import { MODELS } from '../../lib/models';
import { cloudEnabled } from '../../lib/aiRouting';
import { formatDate, MONTHS_IS_SHORT } from '../../lib/dateFormat';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Discipline {
  id: string;
  projectId: string;
  nr: string;
  name: string;
  plannedHours: number;
  progressPct: number;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

interface MonthlyPlan {
  id: string;
  projectId: string;
  disciplineId: string;
  month: string; // YYYY-MM
  plannedHours: number;
}

interface MonthlyActual {
  id: string;
  projectId: string;
  disciplineId: string;
  month: string; // YYYY-MM
  actualHours: number;
  note: string;
}

interface DisciplineRow extends Discipline {
  actualHours: number;    // sum of all monthly actuals
  ev: number;             // plannedHours × (progressPct/100)
  cpi: number;            // ev / actualHours
  eac: number;            // plannedHours / cpi
  ratioHlutfall: number;  // actualHours / plannedHours × 100
  variance: number;       // eac - plannedHours
  status: 'healthy' | 'warning' | 'critical' | 'no-data';
}

// ── EVM helpers ───────────────────────────────────────────────────────────────

function calcEvm(disc: Discipline, actualHours: number): Omit<DisciplineRow, keyof Discipline> {
  const ev = disc.plannedHours * (disc.progressPct / 100);
  const cpi = actualHours > 0 ? ev / actualHours : 0;
  const eac = cpi > 0 ? disc.plannedHours / cpi : disc.plannedHours;
  const ratioHlutfall = disc.plannedHours > 0 ? (actualHours / disc.plannedHours) * 100 : 0;
  const variance = eac - disc.plannedHours;
  let status: DisciplineRow['status'] = 'no-data';
  if (actualHours > 0 && disc.progressPct > 0) {
    status = cpi < 0.7 ? 'critical' : cpi < 0.9 ? 'warning' : 'healthy';
  } else if (actualHours > disc.plannedHours && disc.progressPct === 0) {
    status = 'critical';
  }
  return { actualHours, ev, cpi, eac, ratioHlutfall, variance, status };
}

function fmtH(h: number, decimals = 1): string {
  if (!isFinite(h) || h === 0) return '—';
  return parseFloat(h.toFixed(decimals)).toString();
}
function fmtPct(v: number): string {
  if (!isFinite(v) || v === 0) return '—';
  return `${v.toFixed(1)}%`;
}
function cpiColor(cpi: number): string {
  if (cpi <= 0) return 'text-muted-foreground';
  if (cpi < 0.7) return 'text-red-600 dark:text-red-400';
  if (cpi < 0.9) return 'text-yellow-600 dark:text-yellow-400';
  return 'text-green-600 dark:text-green-400';
}

// Generate rolling months YYYY-MM from startMonth to endMonth (inclusive)
function monthRange(start: string, end: string): string[] {
  const months: string[] = [];
  const [sy, sm] = start.split('-').map(Number);
  const [ey, em] = end.split('-').map(Number);
  let y = sy, m = sm;
  while (y < ey || (y === ey && m <= em)) {
    months.push(`${y}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return months;
}

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  const date = new Date(y, m - 1 + n, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function fmtMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  // ICU-free: the month name comes from dateFormat's own table. Asking Intl for
  // 'is-IS' silently returns English on a WebView2 with trimmed ICU data.
  return `${MONTHS_IS_SHORT[m - 1]} '${String(y).slice(-2)}`;
}

// ── AI parse helper ───────────────────────────────────────────────────────────

async function callAiForHours(
  text: string,
  context: { projectId?: string | null; projectName?: string } = {}
): Promise<string> {
  const useCloud = cloudEnabled();
  const system = 'You are a JSON-only extraction AI. Return only valid JSON, nothing else.';
  const prompt = `Extract the total hours per discipline from the following Business Central / project time summary text.
Return ONLY a JSON array of objects with shape: [{"nr":"01","name":"Verkefnastjórnun","hours":350.5}, ...]
Use the discipline number prefix as "nr". If hours are in decimal format (e.g. 1.253,25) convert to number 1253.25.
Return [] if nothing found.

TEXT:
${text}`;

  const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Timeout')), 30000));

  if (useCloud) {
    // P1-02: the pasted time summary is project content. Send only under the
    // ONE feature grant, bound to this project and destination set.
    const gate = await authorizeFeatureCloudDispatch({
      feature: 'finance_parse',
      subjectId: context.projectId ?? 'finance-parse',
      projectId: context.projectId ?? null,
      projectName: context.projectName,
      surface: 'interactive',
      content: prompt,
      payload: [{ role: 'user', content: prompt }],
    });
    if (!gate.allowed) throw new Error(gate.notice);
    const res = await Promise.race([
      featureCloudService(gate).chat(prompt, system, { temperature: 0.1, maxTokens: 2048, tools: [] }),
      timeout,
    ]);
    return (res as any).response || '';
  }
  const body = {
    model: MODELS.foreground,
    messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
    stream: false, think: false,
    options: { temperature: 0.1, num_predict: 2048 },
  };
  const data = await Promise.race([
    tauriAdapter.invoke('ai:ollama_request', { method: 'POST', endpoint: '/api/chat', body }) as Promise<any>,
    timeout,
  ]);
  return data?.message?.content || '';
}

function parseAiHours(raw: string): Array<{ nr: string; name: string; hours: number }> {
  let s = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  const start = s.indexOf('['), end = s.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  try { return JSON.parse(s.slice(start, end + 1)); } catch { return []; }
}

// ── Print ─────────────────────────────────────────────────────────────────────

function buildPrintHtml(
  rows: DisciplineRow[],
  months: string[],
  monthlyPlan: MonthlyPlan[],
  monthlyActuals: MonthlyActual[],
  projectName: string,
): string {
  const now = formatDate(Date.now());
  const totalBAC = rows.reduce((s, r) => s + r.plannedHours, 0);
  const totalAC  = rows.reduce((s, r) => s + r.actualHours, 0);
  const totalEV  = rows.reduce((s, r) => s + r.ev, 0);
  const overallCPI = totalAC > 0 ? totalEV / totalAC : 0;
  const totalEAC = overallCPI > 0 ? totalBAC / overallCPI : totalBAC;
  const ratio = totalBAC > 0 ? (totalAC / totalBAC * 100) : 0;

  const disciplineRows = rows.map((r, i) => `
    <tr style="background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">
      <td style="font-weight:700;color:#475569;white-space:nowrap">${r.nr || '—'}</td>
      <td style="font-weight:600">${r.name}</td>
      <td style="text-align:right">${fmtH(r.plannedHours)}</td>
      <td style="text-align:right">${fmtH(r.actualHours)}</td>
      <td style="text-align:right">${fmtPct(r.ratioHlutfall)}</td>
      <td style="text-align:right">${fmtPct(r.progressPct)}</td>
      <td style="text-align:right">${fmtH(r.ev)}</td>
      <td style="text-align:right;font-weight:700;color:${r.cpi < 0.7 && r.cpi > 0 ? '#dc2626' : r.cpi < 0.9 && r.cpi > 0 ? '#ca8a04' : r.cpi >= 0.9 ? '#16a34a' : '#94a3b8'}">${r.cpi > 0 ? r.cpi.toFixed(2) : '—'}</td>
      <td style="text-align:right">${fmtH(r.eac)}</td>
      <td style="text-align:right;color:${r.variance > 0 ? '#dc2626' : '#16a34a'}">${r.variance !== 0 ? (r.variance > 0 ? '+' : '') + fmtH(r.variance) : '—'}</td>
    </tr>`).join('');

  // Monthly plan grid
  const planMap = new Map<string, Map<string, number>>();
  for (const p of monthlyPlan) {
    if (!planMap.has(p.disciplineId)) planMap.set(p.disciplineId, new Map());
    planMap.get(p.disciplineId)!.set(p.month, p.plannedHours);
  }
  const actualMap = new Map<string, Map<string, number>>();
  for (const a of monthlyActuals) {
    if (!actualMap.has(a.disciplineId)) actualMap.set(a.disciplineId, new Map());
    actualMap.get(a.disciplineId)!.set(a.month, a.actualHours);
  }

  const planCols = months.map(m => `<th style="text-align:right;white-space:nowrap">${fmtMonthLabel(m)}</th>`).join('');
  const planRows = rows.map((r, i) => {
    const cells = months.map(m => {
      const p = planMap.get(r.id)?.get(m) || 0;
      return `<td style="text-align:right;background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">${p > 0 ? fmtH(p) : ''}</td>`;
    }).join('');
    return `<tr><td style="font-weight:600;background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">${r.nr ? r.nr + ' ' : ''}${r.name}</td>${cells}</tr>`;
  }).join('');
  const planTotals = months.map(m => {
    const t = rows.reduce((s, r) => s + (planMap.get(r.id)?.get(m) || 0), 0);
    return `<td style="text-align:right;font-weight:700">${t > 0 ? fmtH(t) : ''}</td>`;
  }).join('');
  const actualCols = months.map(m => `<th style="text-align:right;white-space:nowrap">${fmtMonthLabel(m)}</th>`).join('');
  const actualRows = rows.map((r, i) => {
    const cells = months.map(m => {
      const a = actualMap.get(r.id)?.get(m) || 0;
      return `<td style="text-align:right;background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">${a > 0 ? fmtH(a) : ''}</td>`;
    }).join('');
    return `<tr><td style="font-weight:600;background:${i % 2 === 0 ? '#fff' : '#f8fafc'}">${r.nr ? r.nr + ' ' : ''}${r.name}</td>${cells}</tr>`;
  }).join('');
  const actualTotals = months.map(m => {
    const t = rows.reduce((s, r) => s + (actualMap.get(r.id)?.get(m) || 0), 0);
    return `<td style="text-align:right;font-weight:700">${t > 0 ? fmtH(t) : ''}</td>`;
  }).join('');

  return `<!DOCTYPE html><html lang="is"><head><meta charset="UTF-8">
<title>Tímayfirlit — ${projectName}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4 landscape;margin:0}
  body{margin:12mm 14mm;font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:9pt;color:#1e293b;background:#fff}
  h1{font-size:18pt;font-weight:800;color:#0f172a;margin-bottom:4px}
  h2{font-size:10pt;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#475569;margin:18px 0 8px;padding-bottom:5px;border-bottom:2px solid #6366f1}
  .meta{font-size:8.5pt;color:#64748b;margin-bottom:14px}
  .stats{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;margin-bottom:18px}
  .stat{padding:8px 10px;border-radius:6px;border:1px solid #e2e8f0;background:#f8fafc}
  .stat-val{font-size:16pt;font-weight:800;line-height:1;color:#0f172a}
  .stat-lbl{font-size:7pt;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#94a3b8;margin-top:2px}
  table{width:100%;border-collapse:collapse;font-size:8.5pt}
  th{background:#4338ca;color:#fff;text-align:left;padding:5px 8px;font-size:7.5pt;font-weight:700;letter-spacing:.05em;text-transform:uppercase;white-space:nowrap}
  td{padding:5px 8px;border-bottom:1px solid #f1f5f9;vertical-align:middle}
  .footer{margin-top:18px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:7.5pt;color:#94a3b8}
  .page-break{page-break-before:always;margin-top:0}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body>
<h1>Tímayfirlit / Hours &amp; Progress</h1>
<div class="meta">${projectName} &nbsp;·&nbsp; Printed ${now}</div>

<div class="stats">
  <div class="stat"><div class="stat-val">${fmtH(totalBAC)}</div><div class="stat-lbl">Samningsáætlun (BAC)</div></div>
  <div class="stat"><div class="stat-val">${fmtH(totalAC)}</div><div class="stat-lbl">Skráðir (AC)</div></div>
  <div class="stat"><div class="stat-val">${fmtPct(ratio)}</div><div class="stat-lbl">AC / BAC</div></div>
  <div class="stat"><div class="stat-val">${fmtH(totalEV)}</div><div class="stat-lbl">Metin framvinda (EV)</div></div>
  <div class="stat" style="background:${overallCPI < 0.7 && overallCPI > 0 ? '#fef2f2;border-color:#fecaca' : overallCPI < 0.9 && overallCPI > 0 ? '#fffbeb;border-color:#fde68a' : '#f0fdf4;border-color:#bbf7d0'}">
    <div class="stat-val" style="color:${overallCPI < 0.7 && overallCPI > 0 ? '#dc2626' : overallCPI < 0.9 && overallCPI > 0 ? '#ca8a04' : '#16a34a'}">${overallCPI > 0 ? overallCPI.toFixed(2) : '—'}</div>
    <div class="stat-lbl">CPI</div>
  </div>
  <div class="stat"><div class="stat-val">${fmtH(totalEAC)}</div><div class="stat-lbl">Áætlað við lok (EAC)</div></div>
</div>

<h2>Verkhlutar — Disciplines</h2>
<table>
  <thead><tr>
    <th style="width:40px">Nr.</th><th>Heiti verkhluta</th>
    <th style="text-align:right;width:80px">BAC</th>
    <th style="text-align:right;width:80px">AC</th>
    <th style="text-align:right;width:70px">AC/BAC</th>
    <th style="text-align:right;width:80px">Framvinda</th>
    <th style="text-align:right;width:70px">EV</th>
    <th style="text-align:right;width:55px">CPI</th>
    <th style="text-align:right;width:80px">EAC</th>
    <th style="text-align:right;width:80px">Frávik</th>
  </tr></thead>
  <tbody>${disciplineRows}
  <tr style="font-weight:700;background:#f8fafc;border-top:2px solid #e2e8f0;break-before:avoid;page-break-before:avoid">
    <td colspan="2" style="text-align:right;font-size:8pt;color:#64748b;text-transform:uppercase;padding:5px 8px">Samtals</td>
    <td style="text-align:right;padding:5px 8px">${fmtH(totalBAC)}</td>
    <td style="text-align:right;padding:5px 8px">${fmtH(totalAC)}</td>
    <td style="text-align:right;padding:5px 8px">${fmtPct(ratio)}</td>
    <td></td>
    <td style="text-align:right;padding:5px 8px">${fmtH(totalEV)}</td>
    <td style="text-align:right;padding:5px 8px">${overallCPI > 0 ? overallCPI.toFixed(2) : '—'}</td>
    <td style="text-align:right;padding:5px 8px">${fmtH(totalEAC)}</td>
    <td style="text-align:right;padding:5px 8px;color:${(totalEAC - totalBAC) > 0 ? '#dc2626' : '#16a34a'}">${(totalEAC - totalBAC) !== 0 ? ((totalEAC - totalBAC) > 0 ? '+' : '') + fmtH(totalEAC - totalBAC) : '—'}</td>
  </tr>
  </tbody>
</table>

<div class="page-break"></div>
<h2>Samningsáætlun — Monthly Plan</h2>
<table>
  <thead><tr><th>Verkhluti</th>${planCols}</tr></thead>
  <tbody>${planRows}
  <tr style="font-weight:700;background:#f8fafc;border-top:2px solid #e2e8f0;break-before:avoid;page-break-before:avoid"><td style="text-align:right;font-size:8pt;color:#64748b;text-transform:uppercase">Samtals</td>${planTotals}</tr>
  </tbody>
</table>

<h2 style="margin-top:18px">Skráðir tímar — Actual Hours by Month</h2>
<table>
  <thead><tr><th>Verkhluti</th>${actualCols}</tr></thead>
  <tbody>${actualRows}
  <tr style="font-weight:700;background:#f8fafc;border-top:2px solid #e2e8f0;break-before:avoid;page-break-before:avoid"><td style="text-align:right;font-size:8pt;color:#64748b;text-transform:uppercase">Samtals</td>${actualTotals}</tr>
  </tbody>
</table>

<div class="footer">
  <span>Tímayfirlit — ${projectName}</span>
  <span>GunnarsNotebook · ${now}</span>
</div>
</body></html>`;
}

// ── Sub-components ─────────────────────────────────────────────────────────────

interface DisciplineFormProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projectId: string;
  initial?: Discipline | null;
  nextSortOrder: number;
  onSaved: () => void;
}
function DisciplineForm({ open, onOpenChange, projectId, initial, nextSortOrder, onSaved }: DisciplineFormProps) {
  const toast = useToast();
  const [nr, setNr] = useState('');
  const [name, setName] = useState('');
  const [plannedHours, setPlannedHours] = useState('0');
  const [sortOrder, setSortOrder] = useState('0');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setNr(initial?.nr || '');
      setName(initial?.name || '');
      setPlannedHours(String(initial?.plannedHours ?? 0));
      setSortOrder(String(initial?.sortOrder ?? nextSortOrder));
    }
  }, [open, initial, nextSortOrder]);

  const save = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const payload = { projectId, nr: nr.trim(), name: name.trim(), plannedHours: parseFloat(plannedHours) || 0, progressPct: initial?.progressPct ?? 0, sortOrder: parseInt(sortOrder) || 0 };
      if (initial) {
        await tauriAdapter.invoke('discipline:update', { id: initial.id, data: payload });
        toast.success('Discipline updated');
      } else {
        await tauriAdapter.invoke('discipline:create', payload);
        toast.success('Discipline added');
      }
      emitDataChanged({ type: 'all', action: initial ? 'update' : 'create', id: initial?.id || '' });
      onOpenChange(false); onSaved();
    } catch (e: any) { toast.error(e?.message || 'Save failed'); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader><DialogTitle>{initial ? 'Edit Discipline' : 'Add Discipline'}</DialogTitle></DialogHeader>
        <div className="grid gap-3 py-1">
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label>Nr.</Label>
              <Input value={nr} onChange={e => setNr(e.target.value)} placeholder="01" />
            </div>
            <div className="grid gap-1.5 col-span-2">
              <Label>Heiti *</Label>
              <Input value={name} onChange={e => setName(e.target.value)} placeholder="Verkefnastjórnun" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Samningsáætlun (tímar)</Label>
              <Input type="number" min={0} step={0.25} value={plannedHours} onChange={e => setPlannedHours(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label>Röðun</Label>
              <Input type="number" min={0} value={sortOrder} onChange={e => setSortOrder(e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} disabled={saving || !name.trim()}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
            {initial ? 'Save' : 'Add'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface LogActualsDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  discipline: DisciplineRow | null;
  projectId: string;
  existingActuals: MonthlyActual[];
  onSaved: () => void;
}
function LogActualsDialog({ open, onOpenChange, discipline, projectId, existingActuals, onSaved }: LogActualsDialogProps) {
  const toast = useToast();
  const [month, setMonth] = useState(currentMonth());
  const [hours, setHours] = useState('');
  const [progress, setProgress] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const myActuals = useMemo(() =>
    (existingActuals || []).filter(a => a.disciplineId === discipline?.id).sort((a, b) => b.month.localeCompare(a.month)),
    [existingActuals, discipline?.id]
  );

  useEffect(() => {
    if (open && discipline) {
      setMonth(currentMonth());
      setHours('');
      setNote('');
      setProgress(String(discipline.progressPct));
    }
  }, [open, discipline]);

  const save = async () => {
    if (!discipline || !hours) return;
    setSaving(true);
    try {
      await tauriAdapter.invoke('discipline:monthly_actuals_upsert', { data: {
        projectId, disciplineId: discipline.id, month,
        actualHours: parseFloat(hours) || 0, note,
      } });
      // Also update progress_pct
      const newPct = parseFloat(progress);
      if (isFinite(newPct) && newPct !== discipline.progressPct) {
        await tauriAdapter.invoke('discipline:update', { id: discipline.id, data: { progressPct: newPct } });
      }
      toast.success('Actuals logged');
      emitDataChanged({ type: 'all', action: 'update', id: discipline.id });
      onSaved(); onOpenChange(false);
    } catch (e: any) { toast.error(e?.message || 'Failed to save'); }
    finally { setSaving(false); }
  };

  const deleteEntry = async (id: string) => {
    setDeleting(id);
    try {
      await tauriAdapter.invoke('discipline:monthly_actuals_delete', id);
      toast.success('Entry deleted');
      emitDataChanged({ type: 'all', action: 'update', id: discipline?.id || '' });
      onSaved();
    } catch { toast.error('Delete failed'); }
    finally { setDeleting(null); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-indigo-500" />
            Log tímar — {discipline?.nr ? `${discipline.nr} ` : ''}{discipline?.name}
          </DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-1">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Mánuður</Label>
              <Input type="month" value={month} onChange={e => setMonth(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label>Skráðir tímar</Label>
              <Input type="number" min={0} step={0.25} value={hours} onChange={e => setHours(e.target.value)} placeholder="e.g. 137.5" />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>Framvinda % (uppfæra)</Label>
            <div className="flex items-center gap-3">
              <Input type="number" min={0} max={100} step={5} value={progress} onChange={e => setProgress(e.target.value)} className="w-28" />
              <span className="text-sm text-muted-foreground">Núverandi: {discipline?.progressPct ?? 0}%</span>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label>Athugasemd</Label>
            <Input value={note} onChange={e => setNote(e.target.value)} placeholder="Optional note…" />
          </div>
        </div>
        {myActuals.length > 0 && (
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Logged entries</div>
            <div className="border rounded-md overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-muted/50"><tr>
                  <th className="text-left px-3 py-1.5">Month</th>
                  <th className="text-right px-3 py-1.5">Hours</th>
                  <th className="text-left px-3 py-1.5">Note</th>
                  <th className="px-3 py-1.5 w-8"></th>
                </tr></thead>
                <tbody>
                  {myActuals.map(a => (
                    <tr key={a.id} className="border-t border-border/50">
                      <td className="px-3 py-1.5 font-medium">{a.month}</td>
                      <td className="px-3 py-1.5 text-right font-semibold">{fmtH(a.actualHours)}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{a.note || '—'}</td>
                      <td className="px-3 py-1.5">
                        <button onClick={() => deleteEntry(a.id)} disabled={deleting === a.id}
                          className="text-muted-foreground hover:text-destructive transition-colors">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={save} disabled={saving || !hours || !discipline}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Clock className="h-4 w-4 mr-1" />}
            Log tímar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface PasteBcDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  disciplines: DisciplineRow[];
  projectId: string;
  onSaved: () => void;
}
function PasteBcDialog({ open, onOpenChange, disciplines, projectId, onSaved }: PasteBcDialogProps) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [month, setMonth] = useState(currentMonth());
  const [analyzing, setAnalyzing] = useState(false);
  const [parsed, setParsed] = useState<Array<{ nr: string; name: string; hours: number; discId?: string }>>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (open) { setText(''); setParsed([]); setMonth(currentMonth()); } }, [open]);

  const analyze = async () => {
    if (!text.trim()) return;
    setAnalyzing(true);
    try {
      const raw = await callAiForHours(text, { projectId });
      const items = parseAiHours(raw);
      if (items.length === 0) { toast.error('Could not extract hours — try pasting the data in a cleaner format'); return; }
      const enriched = items.map(item => {
        const match = disciplines.find(d =>
          d.nr === item.nr ||
          d.name.toLowerCase().includes(item.name.toLowerCase()) ||
          item.name.toLowerCase().includes(d.name.toLowerCase())
        );
        return { ...item, discId: match?.id };
      });
      setParsed(enriched);
    } catch (e: any) { toast.error(e?.message || 'Analysis failed'); }
    finally { setAnalyzing(false); }
  };

  const saveAll = async () => {
    if (parsed.length === 0) return;
    setSaving(true);
    try {
      await Promise.all(parsed.filter(p => p.discId).map(p =>
        tauriAdapter.invoke('discipline:monthly_actuals_upsert', { data: {
          projectId, disciplineId: p.discId!, month, actualHours: p.hours, note: 'Imported from BC',
        } })
      ));
      toast.success(`Logged ${parsed.filter(p => p.discId).length} disciplines for ${month}`);
      emitDataChanged({ type: 'all', action: 'update', id: '' });
      onSaved(); onOpenChange(false);
    } catch (e: any) { toast.error(e?.message || 'Import failed'); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px] max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            Paste frá Business Central
          </DialogTitle>
        </DialogHeader>
        {parsed.length === 0 ? (
          <div className="grid gap-4 py-1">
            <p className="text-sm text-muted-foreground">
              Límdu inn samantekt úr Business Central (tímar á verkhluta).
              Atlas greinir textann og tengir við verkhlutar sjálfkrafa.
            </p>
            <div className="grid gap-1.5">
              <Label>Mánuður</Label>
              <Input type="month" value={month} onChange={e => setMonth(e.target.value)} className="w-44" />
            </div>
            <div className="grid gap-1.5">
              <Label>Texti úr BC</Label>
              <Textarea value={text} onChange={e => setText(e.target.value)} rows={10}
                placeholder="Límdu hér inn texta með tímasamantekt á verkhluta…"
                className="text-sm font-mono resize-none" />
            </div>
            <div className="flex gap-2">
              <Button onClick={analyze} disabled={analyzing || !text.trim()} className="gap-1.5">
                {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {analyzing ? 'Greinir…' : 'Greina'}
              </Button>
              <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={analyzing}>Hætta við</Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 py-1">
            <p className="text-sm font-medium">Atlas fann eftirfarandi tímar — athugaðu og staðfestu:</p>
            <div className="border rounded-md overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-muted/50"><tr>
                  <th className="text-left px-3 py-1.5">Úr BC</th>
                  <th className="text-right px-3 py-1.5">Tímar</th>
                  <th className="text-left px-3 py-1.5">Tengist</th>
                </tr></thead>
                <tbody>
                  {parsed.map((p, i) => (
                    <tr key={i} className="border-t border-border/50">
                      <td className="px-3 py-1.5">{p.nr ? `${p.nr} ` : ''}{p.name}</td>
                      <td className="px-3 py-1.5 text-right font-semibold">{fmtH(p.hours)}</td>
                      <td className="px-3 py-1.5">
                        {p.discId
                          ? <span className="text-green-600 text-xs font-medium flex items-center gap-1"><CheckCircle2 className="h-3 w-3" />{disciplines.find(d => d.id === p.discId)?.name}</span>
                          : <span className="text-amber-600 text-xs font-medium flex items-center gap-1"><AlertTriangle className="h-3 w-3" />Ekki tengd</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              {parsed.filter(p => p.discId).length} af {parsed.length} verkhlutar tengdir — mánuður: <strong>{month}</strong>
            </p>
            <DialogFooter className="flex-col sm:flex-row gap-2">
              <Button variant="outline" onClick={() => setParsed([])} className="mr-auto">← Til baka</Button>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>Hætta við</Button>
              <Button onClick={saveAll} disabled={saving || parsed.filter(p => p.discId).length === 0} className="gap-1.5">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Vista {parsed.filter(p => p.discId).length} færslur
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

interface FinanceTrackerProps {
  projectId: string;
  projectName: string;
}

export function FinanceTracker({ projectId, projectName }: FinanceTrackerProps) {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<'verkhlutar' | 'samningsaetlun' | 'framvinda'>('verkhlutar');
  const [disciplines, setDisciplines] = useState<Discipline[]>([]);
  const [monthlyPlan, setMonthlyPlan] = useState<MonthlyPlan[]>([]);
  const [monthlyActuals, setMonthlyActuals] = useState<MonthlyActual[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editingDisc, setEditingDisc] = useState<Discipline | null>(null);
  const [deletingDisc, setDeletingDisc] = useState<Discipline | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [logTarget, setLogTarget] = useState<DisciplineRow | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const [editingCell, setEditingCell] = useState<{ discId: string; month: string } | null>(null);
  const [cellValue, setCellValue] = useState('');
  const cancelCellRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const [discs, plan, actuals] = await Promise.all([
        tauriAdapter.invoke<any[]>('discipline:list', { projectId }),
        tauriAdapter.invoke<any[]>('discipline:monthly_plan_list', { projectId }),
        tauriAdapter.invoke<any[]>('discipline:monthly_actuals_list', { projectId }),
      ]);
      setDisciplines(discs || []);
      setMonthlyPlan(plan || []);
      setMonthlyActuals(actuals || []);
    } catch (e) {
      // Reaches the in-app log viewer. Silent here meant an empty hours
      // table was indistinguishable from a load that failed.
      appError('[FinanceTracker]', 'Could not load discipline hours', { error: String(e) });
    }
    finally { setLoading(false); }
  }, [projectId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const handler = () => load();
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [load]);

  // Build enriched rows
  const actualsMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of monthlyActuals) {
      m.set(a.disciplineId, (m.get(a.disciplineId) || 0) + a.actualHours);
    }
    return m;
  }, [monthlyActuals]);

  const rows: DisciplineRow[] = useMemo(() =>
    disciplines.map(d => ({ ...d, ...calcEvm(d, actualsMap.get(d.id) || 0) })),
    [disciplines, actualsMap]
  );

  // Month range for grids: earliest plan month or 12 months back, up to furthest plan month or 6 months ahead
  const gridMonths = useMemo(() => {
    const allMonths = [
      ...monthlyPlan.map(p => p.month),
      ...monthlyActuals.map(a => a.month),
    ];
    const cm = currentMonth();
    const start = allMonths.length > 0 ? [allMonths.reduce((a, b) => a < b ? a : b), addMonths(cm, -5)].reduce((a, b) => a < b ? a : b) : addMonths(cm, -5);
    const end = allMonths.length > 0 ? [allMonths.reduce((a, b) => a > b ? a : b), addMonths(cm, 6)].reduce((a, b) => a > b ? a : b) : addMonths(cm, 6);
    return monthRange(start, end);
  }, [monthlyPlan, monthlyActuals]);

  // Plan/actual lookup maps
  const planMap = useMemo(() => {
    const m = new Map<string, Map<string, number>>();
    for (const p of monthlyPlan) {
      if (!m.has(p.disciplineId)) m.set(p.disciplineId, new Map());
      m.get(p.disciplineId)!.set(p.month, p.plannedHours);
    }
    return m;
  }, [monthlyPlan]);

  const actualByMonth = useMemo(() => {
    const m = new Map<string, Map<string, number>>();
    for (const a of monthlyActuals) {
      if (!m.has(a.disciplineId)) m.set(a.disciplineId, new Map());
      m.get(a.disciplineId)!.set(a.month, a.actualHours);
    }
    return m;
  }, [monthlyActuals]);

  // Chart data: monthly planned vs actual totals
  const chartData = useMemo(() => {
    return gridMonths.map(m => {
      const planned = disciplines.reduce((s, d) => s + (planMap.get(d.id)?.get(m) || 0), 0);
      const actual = disciplines.reduce((s, d) => s + (actualByMonth.get(d.id)?.get(m) || 0), 0);
      return { month: fmtMonthLabel(m), planned: planned > 0 ? planned : 0, actual: actual > 0 ? actual : 0 };
    });
  }, [gridMonths, disciplines, planMap, actualByMonth]);

  // Cumulative chart
  const cumulativeData = useMemo(() => {
    let cumPlan = 0, cumActual = 0;
    return chartData.map(d => {
      cumPlan += d.planned;
      cumActual += d.actual;
      return { ...d, cumPlan, cumActual };
    });
  }, [chartData]);

  // Summary totals
  const totalBAC = rows.reduce((s, r) => s + r.plannedHours, 0);
  const totalAC  = rows.reduce((s, r) => s + r.actualHours, 0);
  const totalEV  = rows.reduce((s, r) => s + r.ev, 0);
  const overallCPI = totalAC > 0 ? totalEV / totalAC : 0;
  const totalEAC = overallCPI > 0 ? totalBAC / overallCPI : totalBAC;
  const ratio = totalBAC > 0 ? (totalAC / totalBAC * 100) : 0;

  const deleteDisc = async () => {
    if (!deletingDisc) return;
    try {
      const removed = await tauriAdapter.invoke<number>('discipline:delete', deletingDisc.id);
      if (!removed) { toast.error('Nothing was changed.'); setDeletingDisc(null); load(); return; }
      toast.success('Deleted');
      setDeletingDisc(null);
      load();
    } catch { toast.error('Delete failed'); }
  };

  const savePlanCell = async (discId: string, month: string, val: string) => {
    if (cancelCellRef.current) { cancelCellRef.current = false; return; }
    setEditingCell(null);
    const hours = parseFloat(val) || 0;
    try {
      await tauriAdapter.invoke('discipline:monthly_plan_upsert', { data: { projectId, disciplineId: discId, month, plannedHours: hours } });
      load();
    } catch { toast.error('Save failed'); }
  };

  const updateProgress = async (disc: Discipline, pct: number) => {
    try {
      await tauriAdapter.invoke('discipline:update', { id: disc.id, data: { progressPct: pct } });
      load();
    } catch { toast.error('Update failed'); }
  };

  const exportCsv = () => {
    const headers = ['Nr.', 'Heiti', 'Samningsáætlun', 'Skráðir', 'AC/BAC%', 'Framvinda%', 'EV', 'CPI', 'EAC', 'Frávik'];
    const csvRows = rows.map(r => [r.nr, r.name, r.plannedHours, r.actualHours, r.ratioHlutfall.toFixed(1), r.progressPct.toFixed(1), r.ev.toFixed(1), r.cpi > 0 ? r.cpi.toFixed(2) : '0', r.eac.toFixed(1), r.variance.toFixed(1)]);
    downloadCSV(headers, csvRows.map(r => r.map(String)), `timayfirlit-${projectId}-${currentMonth()}.csv`);
    toast.success('CSV exported');
  };

  const printReport = () => {
    const ok = printHtmlReport(buildPrintHtml(rows, gridMonths, monthlyPlan, monthlyActuals, projectName));
    if (ok) toast.success('Sent to printer'); else toast.error('Print failed');
  };

  const TABS = [
    { key: 'verkhlutar', label: 'Verkhlutar' },
    { key: 'samningsaetlun', label: 'Samningsáætlun' },
    { key: 'framvinda', label: 'Framvinda' },
  ] as const;

  if (loading) return <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">Loading…</div>;

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b shrink-0">
        <div>
          <h1 className="text-lg font-semibold">Tímayfirlit</h1>
          <p className="text-xs text-muted-foreground">Hours &amp; progress by discipline</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={() => setPasteOpen(true)} disabled={disciplines.length === 0}>
            <Sparkles className="h-3.5 w-3.5" />BC Import
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={exportCsv} disabled={rows.length === 0}>
            <Download className="h-3.5 w-3.5" />CSV
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5 h-8 text-xs" onClick={printReport} disabled={rows.length === 0}>
            <Printer className="h-3.5 w-3.5" />Print
          </Button>
          <Button size="sm" className="gap-1.5" onClick={() => { setEditingDisc(null); setFormOpen(true); }}>
            <Plus className="h-4 w-4" />Add Discipline
          </Button>
        </div>
      </div>

      {/* Summary strip */}
      {rows.length > 0 && (
        <div className="flex gap-4 px-6 py-2.5 border-b bg-muted/20 shrink-0 overflow-x-auto text-sm">
          <div><span className="text-muted-foreground text-xs font-medium">BAC</span><div className="font-bold">{fmtH(totalBAC)} h</div></div>
          <div><span className="text-muted-foreground text-xs font-medium">Skráðir (AC)</span><div className="font-bold">{fmtH(totalAC)} h</div></div>
          <div><span className="text-muted-foreground text-xs font-medium">AC/BAC</span><div className="font-bold">{fmtPct(ratio)}</div></div>
          <div><span className="text-muted-foreground text-xs font-medium">EV</span><div className="font-bold">{fmtH(totalEV)} h</div></div>
          <div><span className="text-muted-foreground text-xs font-medium">CPI</span>
            <div className={`font-bold flex items-center gap-1 ${cpiColor(overallCPI)}`}>
              {overallCPI >= 0.9 ? <TrendingUp className="h-3.5 w-3.5" /> : overallCPI > 0 ? <TrendingDown className="h-3.5 w-3.5" /> : null}
              {overallCPI > 0 ? overallCPI.toFixed(2) : '—'}
            </div>
          </div>
          <div><span className="text-muted-foreground text-xs font-medium">EAC</span><div className="font-bold">{fmtH(totalEAC)} h</div></div>
          <div><span className="text-muted-foreground text-xs font-medium">Frávik</span>
            <div className={`font-bold ${(totalEAC - totalBAC) > 0 ? 'text-red-600' : (totalEAC - totalBAC) < 0 ? 'text-green-600' : ''}`}>
              {(totalEAC - totalBAC) !== 0 ? `${(totalEAC - totalBAC) > 0 ? '+' : ''}${fmtH(totalEAC - totalBAC)} h` : '—'}
            </div>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex border-b px-6 shrink-0">
        {TABS.map(t => (
          <button key={t.key} onClick={() => setActiveTab(t.key)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${activeTab === t.key ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab: Verkhlutar */}
      {activeTab === 'verkhlutar' && (
        <div className="flex-1 overflow-y-auto">
          {rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-60 gap-3 text-muted-foreground">
              <Clock className="h-10 w-10 opacity-30" />
              <p className="text-sm">No disciplines yet. Add your first one.</p>
              <Button size="sm" onClick={() => { setEditingDisc(null); setFormOpen(true); }}>Add Discipline</Button>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-background border-b">
                <tr className="text-xs text-muted-foreground uppercase">
                  <th className="text-left px-4 py-2 w-12">Nr.</th>
                  <th className="text-left px-4 py-2">Heiti verkhluta</th>
                  <th className="text-right px-4 py-2 w-24">BAC</th>
                  <th className="text-right px-4 py-2 w-24">Skráðir</th>
                  <th className="text-right px-4 py-2 w-20">AC/BAC</th>
                  <th className="text-right px-4 py-2 w-28">Framvinda %</th>
                  <th className="text-right px-4 py-2 w-20">EV</th>
                  <th className="text-right px-4 py-2 w-16">CPI</th>
                  <th className="text-right px-4 py-2 w-24">EAC</th>
                  <th className="text-right px-4 py-2 w-24">Frávik</th>
                  <th className="px-4 py-2 w-24"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <>
                    <tr key={r.id} className="border-b hover:bg-muted/30 transition-colors group">
                      <td className="px-4 py-2.5 font-mono text-xs font-semibold text-muted-foreground">{r.nr || '—'}</td>
                      <td className="px-4 py-2.5 font-medium flex items-center gap-1.5">
                        <button onClick={() => setExpandedRows(prev => { const n = new Set(prev); n.has(r.id) ? n.delete(r.id) : n.add(r.id); return n; })}
                          className="text-muted-foreground hover:text-foreground">
                          {expandedRows.has(r.id) ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                        </button>
                        {r.name}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{fmtH(r.plannedHours)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{fmtH(r.actualHours)}</td>
                      <td className={`px-4 py-2.5 text-right tabular-nums ${r.ratioHlutfall > 100 ? 'text-red-600 font-semibold' : ''}`}>{fmtPct(r.ratioHlutfall)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <div className="w-16 bg-muted rounded-full h-1.5 overflow-hidden">
                            <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${Math.min(r.progressPct, 100)}%` }} />
                          </div>
                          <span className="text-xs w-10 text-right">{r.progressPct > 0 ? `${r.progressPct}%` : '—'}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{fmtH(r.ev)}</td>
                      <td className={`px-4 py-2.5 text-right tabular-nums font-semibold ${cpiColor(r.cpi)}`}>
                        {r.cpi > 0 ? r.cpi.toFixed(2) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{fmtH(r.eac)}</td>
                      <td className={`px-4 py-2.5 text-right tabular-nums ${r.variance > 0 ? 'text-red-600' : r.variance < 0 ? 'text-green-600' : ''}`}>
                        {r.variance !== 0 ? `${r.variance > 0 ? '+' : ''}${fmtH(r.variance)}` : '—'}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <Button variant="ghost" size="icon" className="h-6 w-6" title="Log tímar"
                            onClick={() => { setLogTarget(r); setLogOpen(true); }}>
                            <Clock className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-6 w-6"
                            onClick={() => { setEditingDisc(r); setFormOpen(true); }}>
                            <Edit2 className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive hover:text-destructive"
                            onClick={() => setDeletingDisc(r)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                    {expandedRows.has(r.id) && (
                      <tr key={`${r.id}-expand`} className="bg-muted/20">
                        <td colSpan={11} className="px-8 py-3">
                          <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Monthly actuals for {r.name}</div>
                          <div className="flex flex-wrap gap-2 items-center">
                            {monthlyActuals.filter(a => a.disciplineId === r.id).sort((a, b) => a.month.localeCompare(b.month)).map(a => (
                              <div key={a.id} className="flex items-center gap-1.5 bg-background border rounded px-2 py-1 text-xs">
                                <span className="font-medium text-muted-foreground">{a.month}</span>
                                <span className="font-bold">{fmtH(a.actualHours)} h</span>
                                {a.note && <span className="text-muted-foreground">· {a.note}</span>}
                              </div>
                            ))}
                            {monthlyActuals.filter(a => a.disciplineId === r.id).length === 0 && (
                              <span className="text-xs text-muted-foreground">No entries yet</span>
                            )}
                            <Button variant="outline" size="sm" className="h-6 text-xs gap-1 ml-2"
                              onClick={() => { setLogTarget(r); setLogOpen(true); }}>
                              <Plus className="h-3 w-3" />Log
                            </Button>
                            {/* Progress slider */}
                            <div className="flex items-center gap-2 ml-4">
                              <span className="text-xs text-muted-foreground">Framvinda:</span>
                              <input type="range" min={0} max={100} step={5} value={r.progressPct}
                                onChange={e => updateProgress(r, parseInt(e.target.value))}
                                className="w-24 accent-indigo-600" />
                              <span className="text-xs font-medium w-8">{r.progressPct}%</span>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
              <tfoot className="border-t-2">
                <tr className="text-xs font-bold bg-muted/30">
                  <td className="px-4 py-2.5" colSpan={2}>Samtals</td>
                  <td className="px-4 py-2.5 text-right">{fmtH(totalBAC)}</td>
                  <td className="px-4 py-2.5 text-right">{fmtH(totalAC)}</td>
                  <td className={`px-4 py-2.5 text-right ${ratio > 100 ? 'text-red-600' : ''}`}>{fmtPct(ratio)}</td>
                  <td></td>
                  <td className="px-4 py-2.5 text-right">{fmtH(totalEV)}</td>
                  <td className={`px-4 py-2.5 text-right ${cpiColor(overallCPI)}`}>{overallCPI > 0 ? overallCPI.toFixed(2) : '—'}</td>
                  <td className="px-4 py-2.5 text-right">{fmtH(totalEAC)}</td>
                  <td className={`px-4 py-2.5 text-right ${(totalEAC - totalBAC) > 0 ? 'text-red-600' : (totalEAC - totalBAC) < 0 ? 'text-green-600' : ''}`}>
                    {(totalEAC - totalBAC) !== 0 ? `${(totalEAC - totalBAC) > 0 ? '+' : ''}${fmtH(totalEAC - totalBAC)}` : '—'}
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      )}

      {/* Tab: Samningsáætlun */}
      {activeTab === 'samningsaetlun' && (
        <div className="flex-1 overflow-auto">
          {disciplines.length > 0 && (
            <p className="text-xs text-muted-foreground px-4 py-1.5 border-b bg-muted/20 flex items-center gap-1.5">
              <span className="font-medium">Tvísmelltu</span> á reit til að breyta — Enter eða smelltu utan til að vista.
            </p>
          )}
          {disciplines.length === 0 ? (
            <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">Add disciplines first.</div>
          ) : (
            <table className="text-xs border-collapse min-w-max">
              <thead className="sticky top-0 bg-background z-10">
                <tr>
                  <th className="text-left px-4 py-2.5 border-b border-r font-semibold min-w-[200px] sticky left-0 bg-background z-20">Verkhluti</th>
                  <th className="text-right px-3 py-2.5 border-b font-semibold w-24 bg-muted/30">Samtals</th>
                  {gridMonths.map(m => (
                    <th key={m} className={`text-right px-3 py-2.5 border-b font-medium w-20 whitespace-nowrap ${m === currentMonth() ? 'bg-indigo-50 dark:bg-indigo-950/30' : ''}`}>
                      {fmtMonthLabel(m)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {disciplines.map((d, i) => {
                  const rowTotal = gridMonths.reduce((s, m) => s + (planMap.get(d.id)?.get(m) || 0), 0);
                  return (
                    <tr key={d.id} className={`hover:bg-muted/20 ${i % 2 === 0 ? '' : 'bg-muted/10'}`}>
                      <td className="px-4 py-2 border-b border-r font-medium sticky left-0 bg-inherit z-10">
                        {d.nr ? <span className="text-muted-foreground mr-1.5">{d.nr}</span> : null}{d.name}
                        <div className="text-muted-foreground text-[10px]">BAC: {fmtH(d.plannedHours)} h</div>
                      </td>
                      <td className={`px-3 py-2 border-b text-right font-semibold ${rowTotal > d.plannedHours ? 'text-red-600' : rowTotal > 0 ? 'text-indigo-600' : 'text-muted-foreground'}`}>
                        {rowTotal > 0 ? fmtH(rowTotal) : '—'}
                      </td>
                      {gridMonths.map(m => {
                        const val = planMap.get(d.id)?.get(m) || 0;
                        const isEditing = editingCell?.discId === d.id && editingCell?.month === m;
                        return (
                          <td key={m} className={`px-1 py-1 border-b text-right ${m === currentMonth() ? 'bg-indigo-50/50 dark:bg-indigo-950/20' : ''}`}
                            onDoubleClick={() => { setEditingCell({ discId: d.id, month: m }); setCellValue(String(val || '')); }}>
                            {isEditing ? (
                              <input
                                autoFocus
                                type="number" min={0} step={0.25}
                                value={cellValue}
                                onChange={e => setCellValue(e.target.value)}
                                onBlur={() => savePlanCell(d.id, m, cellValue)}
                                onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { cancelCellRef.current = true; setEditingCell(null); } }}
                                className="w-full text-right bg-white dark:bg-background border rounded px-1 py-0 text-xs outline-none ring-1 ring-indigo-500"
                              />
                            ) : (
                              <span title="Tvísmelltu til að breyta" className={`cursor-pointer ${val > 0 ? 'font-medium' : 'text-muted-foreground/30'}`}>
                                {val > 0 ? fmtH(val) : '·'}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t-2">
                <tr className="font-bold">
                  <td className="px-4 py-2 border-b sticky left-0 bg-background z-10">Samtals</td>
                  <td className="px-3 py-2 border-b text-right">{fmtH(disciplines.reduce((s, d) => s + gridMonths.reduce((ss, m) => ss + (planMap.get(d.id)?.get(m) || 0), 0), 0))}</td>
                  {gridMonths.map(m => {
                    const t = disciplines.reduce((s, d) => s + (planMap.get(d.id)?.get(m) || 0), 0);
                    return <td key={m} className={`px-3 py-2 border-b text-right ${m === currentMonth() ? 'bg-indigo-50/50 dark:bg-indigo-950/20' : ''}`}>{t > 0 ? fmtH(t) : ''}</td>;
                  })}
                </tr>
              </tfoot>
            </table>
          )}
          {disciplines.length > 0 && (
            <div className="px-4 pt-2 pb-1">
              <p className="text-xs text-muted-foreground">Double-click any cell to edit planned hours. Current month highlighted in indigo.</p>
            </div>
          )}
        </div>
      )}

      {/* Tab: Framvinda */}
      {activeTab === 'framvinda' && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {disciplines.length === 0 ? (
            <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">Add disciplines first.</div>
          ) : (
            <>
              {/* Monthly bar chart */}
              <div>
                <h3 className="text-sm font-semibold mb-3">Tímar á mánuði — Planned vs Actual</h3>
                <ResponsiveContainer width="100%" height={220}>
                  <ComposedChart data={chartData} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => [`${v.toFixed(1)} h`]} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="planned" name="Áætlaðir tímar" fill="#c7d2fe" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="actual" name="Skráðir tímar" fill="#6366f1" radius={[3, 3, 0, 0]} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              {/* Cumulative line chart */}
              <div>
                <h3 className="text-sm font-semibold mb-3">Uppsafnaðir tímar — Cumulative</h3>
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={cumulativeData} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => [`${v.toFixed(1)} h`]} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line type="monotone" dataKey="cumPlan" name="Áætlað uppsafnað" stroke="#c7d2fe" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="cumActual" name="Raunverulegt uppsafnað" stroke="#6366f1" strokeWidth={2.5} dot={{ r: 3, fill: '#6366f1' }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              {/* Per-discipline progress bars */}
              <div>
                <h3 className="text-sm font-semibold mb-3">Framvinda á verkhluta</h3>
                <div className="space-y-3">
                  {rows.map(r => (
                    <div key={r.id} className="grid grid-cols-[180px_1fr_80px_60px] gap-3 items-center">
                      <div className="text-sm font-medium truncate">{r.nr ? <span className="text-muted-foreground text-xs mr-1">{r.nr}</span> : null}{r.name}</div>
                      <div className="relative h-5 bg-muted rounded-full overflow-hidden">
                        {/* BAC consumed bar */}
                        <div className="absolute h-full bg-red-200 dark:bg-red-900/40 rounded-full transition-all"
                          style={{ width: `${Math.min(r.ratioHlutfall, 100)}%` }} />
                        {/* Progress bar */}
                        <div className="absolute h-full bg-indigo-500 rounded-full transition-all opacity-80"
                          style={{ width: `${r.progressPct}%` }} />
                        <div className="absolute inset-0 flex items-center px-2">
                          <span className="text-[10px] font-semibold text-white mix-blend-normal drop-shadow">
                            {r.progressPct > 0 ? `${r.progressPct}% done` : ''}
                          </span>
                        </div>
                      </div>
                      <div className="text-right text-xs">
                        <div className="font-medium">{fmtH(r.actualHours)} h</div>
                        <div className="text-muted-foreground">of {fmtH(r.plannedHours)}</div>
                      </div>
                      <div className={`text-right text-xs font-bold ${cpiColor(r.cpi)}`}>
                        {r.cpi > 0 ? `CPI ${r.cpi.toFixed(2)}` : '—'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Dialogs */}
      <DisciplineForm
        open={formOpen}
        onOpenChange={setFormOpen}
        projectId={projectId}
        initial={editingDisc}
        nextSortOrder={disciplines.length}
        onSaved={load}
      />
      <LogActualsDialog
        open={logOpen}
        onOpenChange={setLogOpen}
        discipline={logTarget}
        projectId={projectId}
        existingActuals={monthlyActuals}
        onSaved={load}
      />
      <PasteBcDialog
        open={pasteOpen}
        onOpenChange={setPasteOpen}
        disciplines={rows}
        projectId={projectId}
        onSaved={load}
      />
      <ConfirmDialog
        open={!!deletingDisc}
        onOpenChange={v => !v && setDeletingDisc(null)}
        title="Delete Discipline"
        description={`Delete "${deletingDisc?.name}"? All monthly plan and actual data for this discipline will also be removed.`}
        confirmText="Delete"
        variant="destructive"
        onConfirm={deleteDisc}
      />
    </div>
  );
}
