/**
 * Risk Register — formal project risk log with likelihood/impact matrix.
 * Risks are persisted to SQLite via risk:create/list/update/delete IPC.
 */

import { useProjectVisibility } from '../store/useProjectVisibilityStore';
import { useAtlasContextStore } from '../store/useAtlasContextStore';
import { AtlasCurrentTargetChip } from '../components/ai/AtlasCurrentTargetChip';
import { partitionByProjectVisibility } from '../lib/projectVisibility';
import { ParkedProjectsNotice, useProjectOptionLabel } from '../components/project/ParkedProjectsNotice';
import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { printHtmlReport, downloadCSV } from '../lib/exportUtils';
import { Plus, Trash2, Shield, Edit3, Edit2, Download, Printer } from 'lucide-react';
import { ChainSuggestionBanner } from '../components/registers/ChainSuggestionBanner';
import { getRiskChainSuggestions } from '../lib/registerChainService';
import { RelatedItemsSection } from '../components/registers/RelatedItemsSection';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { useToast } from '../components/ui/toast';
import { tauriAdapter } from '../lib/tauriAdapter';
import { DATA_CHANGED_EVENT, emitDataChanged, DataChangedDetail } from '../lib/toolExecutor';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog';
import type { ProjectRisk as RiskWire } from '../lib/bindings';
import { formatDate } from '../lib/dateFormat';
import { isOpenRisk, isCriticalOpenRisk, isHighOpenRisk, RISK_STATUSES, type RiskStatus } from '../lib/riskStatus';
import { BulkActionBar } from '../components/registers/BulkActionBar';
import { applyToSelection, describePartialFailure } from '../lib/bulkRegisterUpdate';

// Derived from the ts-rs–generated wire type (Rust ProjectRisk = source of truth).
// Narrows status to its enum; keeps dueDate optional for form ergonomics.
export interface Risk extends Omit<RiskWire, 'status' | 'dueDate'> {
  status: RiskStatus;
  dueDate?: number | null;
}

const CATEGORIES = ['general', 'schedule', 'budget', 'quality', 'safety', 'regulatory', 'resource', 'scope', 'client', 'environmental'];
// `mitigating` was reachable in the DB — written by scheduleRiskService's own
// enum and by Atlas through update_risk — but was missing from this list, so a
// risk under active mitigation matched no filter and vanished from every count.
const STATUSES: RiskStatus[] = ['open', 'mitigating', 'mitigated', 'accepted', 'closed'];

// Translation function shape — module-level helpers (CSV/print) run outside
// React so they take `t` as a parameter rather than the hook.
type TFn = (key: string, options?: Record<string, unknown>) => string;

const CATEGORY_LABEL_KEY: Record<string, string> = {
  general: 'registers:riskCategoryGeneral',
  schedule: 'registers:riskCategorySchedule',
  budget: 'registers:riskCategoryBudget',
  quality: 'registers:riskCategoryQuality',
  safety: 'registers:riskCategorySafety',
  regulatory: 'registers:riskCategoryRegulatory',
  resource: 'registers:riskCategoryResource',
  scope: 'registers:riskCategoryScope',
  client: 'registers:riskCategoryClient',
  environmental: 'registers:riskCategoryEnvironmental',
};

// Exhaustive over RiskStatus (not just the STATUSES filter array below, which
// intentionally omits `occurred` from the dropdown) — a risk row can carry
// any real status, and riskStatus.ts is explicit that `occurred` still needs
// a correct, non-fallback label wherever a row is rendered.
const RISK_STATUS_LABEL_KEY: Record<RiskStatus, string> = {
  open: 'registers:riskStatusOpen',
  mitigating: 'registers:riskStatusMitigating',
  mitigated: 'registers:riskStatusMitigated',
  accepted: 'registers:riskStatusAccepted',
  closed: 'registers:riskStatusClosed',
  occurred: 'registers:riskStatusOccurred',
};

function riskLevel(score: number, t: TFn): { label: string; color: string; bg: string } {
  if (score >= 15) return { label: t('registers:riskLevelCritical'), color: 'text-red-400', bg: 'bg-red-500/15 border-red-500/30' };
  if (score >= 9)  return { label: t('registers:riskLevelHigh'),     color: 'text-orange-400', bg: 'bg-orange-500/15 border-orange-500/30' };
  if (score >= 4)  return { label: t('registers:riskLevelMedium'),   color: 'text-amber-400', bg: 'bg-amber-500/15 border-amber-500/30' };
  return              { label: t('registers:riskLevelLow'),      color: 'text-emerald-400', bg: 'bg-emerald-500/15 border-emerald-500/30' };
}

interface RiskFormProps {
  projectId: string;
  initial?: Partial<Risk>;
  onSave: (data: Partial<Risk>) => void;
  onCancel: () => void;
}

function RiskForm({ projectId, initial, onSave, onCancel }: RiskFormProps) {
  const { t } = useTranslation(['registers', 'common']);
  const [form, setForm] = useState({
    title: initial?.title || '',
    description: initial?.description || '',
    category: initial?.category || 'general',
    likelihood: initial?.likelihood ?? 2,
    impact: initial?.impact ?? 2,
    status: initial?.status || 'open',
    mitigation: initial?.mitigation || '',
    owner: initial?.owner || '',
  });

  const score = form.likelihood * form.impact;
  const level = riskLevel(score, t);

  return (
    <div className="space-y-4 p-4 border rounded-xl bg-card">
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">
          <Input
            placeholder={t('registers:riskTitlePlaceholder')}
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
        </div>
        <div className="col-span-2">
          <Textarea
            placeholder={t('common:description')}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            rows={2}
          />
        </div>

        <div>
          <label className="text-xs text-muted-foreground mb-1 block">{t('common:category')}</label>
          <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
            <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{t(CATEGORY_LABEL_KEY[c])}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div>
          <label className="text-xs text-muted-foreground mb-1 block">{t('common:status')}</label>
          <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v as Risk['status'] })}>
            <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              {STATUSES.map((s) => <SelectItem key={s} value={s}>{t(RISK_STATUS_LABEL_KEY[s])}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <div>
          <label className="text-xs text-muted-foreground mb-1 block">{t('registers:likelihoodLabel', { n: form.likelihood })}</label>
          <input type="range" min={1} max={5} value={form.likelihood}
            onChange={(e) => setForm({ ...form, likelihood: Number(e.target.value) })}
            className="w-full accent-primary" />
        </div>

        <div>
          <label className="text-xs text-muted-foreground mb-1 block">{t('registers:impactLabel', { n: form.impact })}</label>
          <input type="range" min={1} max={5} value={form.impact}
            onChange={(e) => setForm({ ...form, impact: Number(e.target.value) })}
            className="w-full accent-primary" />
        </div>

        <div className={`col-span-2 px-3 py-2 rounded-lg border text-sm font-medium ${level.bg} ${level.color}`}>
          {t('registers:riskScoreLabel', { score, level: level.label })}
        </div>

        <div>
          <Input placeholder={t('common:owner')} value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} />
        </div>

        <div className="col-span-2">
          <Textarea
            placeholder={t('registers:mitigationPlanPlaceholder')}
            value={form.mitigation}
            onChange={(e) => setForm({ ...form, mitigation: e.target.value })}
            rows={2}
          />
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>{t('common:cancel')}</Button>
        <Button size="sm" disabled={!form.title.trim()} onClick={() => onSave({ ...form, projectId })}>
          {initial?.id ? t('registers:updateRisk') : t('registers:addRisk')}
        </Button>
      </div>
    </div>
  );
}

// ── Export helpers ────────────────────────────────────────────────────────────

function exportRisksToCSV(risks: Risk[], projectName: string, t: TFn): boolean {
  const headers = [
    '#', t('common:title'), t('common:category'), t('registers:riskLikelihoodColumn'), t('registers:riskImpactColumn'),
    t('registers:riskScoreColumn'), t('registers:levelColumnHeader'), t('common:status'), t('common:owner'),
    t('common:description'), t('registers:mitigationColumnHeader'), t('common:created'),
  ];
  const rows = risks.map((r, i) => [
    i + 1, r.title, t(CATEGORY_LABEL_KEY[r.category] ?? 'registers:riskCategoryGeneral'), r.likelihood, r.impact, r.riskScore,
    riskLevel(r.riskScore, t).label, t(RISK_STATUS_LABEL_KEY[r.status]), r.owner || '',
    r.description || '', r.mitigation || '',
    formatDate(r.createdAt),
  ]);
  return downloadCSV(headers, rows, `Risk_Register_${projectName.replace(/[^a-z0-9]/gi, '_')}_${new Date().toISOString().slice(0, 10)}.csv`);
}

function printRiskRegister(risks: Risk[], projectName: string, t: TFn): boolean {
  const fmtDate = (ms: number) => formatDate(ms);
  const levelColorByScore = (score: number) => (score >= 15 ? '#dc2626' : score >= 9 ? '#ea580c' : score >= 4 ? '#ca8a04' : '#16a34a');
  const rows = risks.map((r) => {
    const lv = riskLevel(r.riskScore, t);
    const color = levelColorByScore(r.riskScore);
    return `<tr>
      <td style="font-weight:600;color:${color}">${lv.label}</td>
      <td style="font-weight:600;color:#0f172a">${r.title}</td>
      <td>${t(CATEGORY_LABEL_KEY[r.category] ?? 'registers:riskCategoryGeneral')}</td>
      <td style="text-align:center">${r.likelihood}</td>
      <td style="text-align:center">${r.impact}</td>
      <td style="text-align:center;font-weight:700;color:${color}">${r.riskScore}</td>
      <td><span style="padding:2px 8px;border-radius:99px;font-size:8pt;font-weight:700;background:${isOpenRisk(r) ? '#fef9c3' : '#f0fdf4'};color:${isOpenRisk(r) ? '#854d0e' : '#166534'}">${t(RISK_STATUS_LABEL_KEY[r.status])}</span></td>
      <td>${r.owner || '—'}</td>
      <td style="font-size:8pt;color:#475569">${r.mitigation || '—'}</td>
      <td style="font-size:8pt;color:#94a3b8">${fmtDate(r.createdAt)}</td>
    </tr>`;
  }).join('');

  const summary = {
    total: risks.length,
    open: risks.filter(isOpenRisk).length,
    critical: risks.filter(isCriticalOpenRisk).length,
    high: risks.filter(isHighOpenRisk).length,
  };

  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<title>${t('registers:riskRegisterTitle')} — ${projectName}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  @page{size:A4 landscape;margin:0}
  body{margin:15mm;font-family:'Segoe UI',system-ui,sans-serif;font-size:9.5pt;color:#1e293b}
  h1{font-size:18pt;font-weight:800;color:#0f172a;margin-bottom:4px}
  .meta{font-size:9pt;color:#64748b;margin-bottom:16px}
  .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:20px}
  .stat{padding:10px 14px;border-radius:8px;border:1px solid #e2e8f0}
  .stat-val{font-size:20pt;font-weight:800;line-height:1}
  .stat-lbl{font-size:8pt;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#94a3b8;margin-top:3px}
  table{width:100%;border-collapse:collapse;font-size:8.5pt}
  th{background:#f8fafc;text-align:left;padding:6px 10px;font-size:7.5pt;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#64748b;border-bottom:1px solid #e2e8f0;white-space:nowrap}
  td{padding:6px 10px;border-bottom:1px solid #f1f5f9;vertical-align:top}
  tr:last-child td{border-bottom:none}
  .footer{margin-top:24px;padding-top:10px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:8pt;color:#94a3b8}
  @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style>
</head><body>
<h1>${t('registers:riskRegisterTitle')}</h1>
<div class="meta">${projectName} &nbsp;·&nbsp; ${t('registers:generatedOn', { date: formatDate(Date.now()) })}</div>
<div class="stats">
  <div class="stat"><div class="stat-val" style="color:#475569">${summary.total}</div><div class="stat-lbl">${t('registers:totalRisks')}</div></div>
  <div class="stat"><div class="stat-val" style="color:#d97706">${summary.open}</div><div class="stat-lbl">${t('registers:riskStatusOpen')}</div></div>
  <div class="stat"><div class="stat-val" style="color:#ea580c">${summary.high}</div><div class="stat-lbl">${t('registers:riskLevelHigh')}</div></div>
  <div class="stat" style="background:#fef2f2;border-color:#fecaca"><div class="stat-val" style="color:#dc2626">${summary.critical}</div><div class="stat-lbl">${t('registers:riskLevelCritical')}</div></div>
</div>
<table>
  <thead><tr>
    <th style="width:70px">${t('registers:levelColumnHeader')}</th><th>${t('common:title')}</th><th style="width:80px">${t('common:category')}</th>
    <th style="width:40px;text-align:center">${t('registers:lColumnHeader')}</th><th style="width:40px;text-align:center">${t('registers:iColumnHeader')}</th>
    <th style="width:50px;text-align:center">${t('registers:scoreColumnHeader')}</th><th style="width:90px">${t('common:status')}</th>
    <th style="width:90px">${t('common:owner')}</th><th>${t('registers:mitigationColumnHeader')}</th><th style="width:80px">${t('common:created')}</th>
  </tr></thead>
  <tbody>${rows || `<tr><td colspan="10" style="text-align:center;color:#94a3b8;font-style:italic;padding:16px">${t('registers:noRisksLoggedTable')}</td></tr>`}</tbody>
</table>
<div class="footer">
  <span>${t('registers:riskRegisterTitle')} — ${projectName}</span>
  <span>GunnarsNotebook · ${formatDate(Date.now())}</span>
</div>
</body></html>`;

  return printHtmlReport(html);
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

function RiskDetailDialog({ risk, onClose, onEdit }: { risk: Risk | null; onClose: () => void; onEdit: (r: Risk) => void }) {
  const { t } = useTranslation(['registers', 'common']);
  if (!risk) return null;
  const level = riskLevel(risk.riskScore, t);
  return (
    <Dialog open={!!risk} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-[620px] max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-start justify-between gap-3 pr-6">
            <div className="flex-1">
              <DialogTitle>{risk.title}</DialogTitle>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold border ${level.bg} ${level.color}`}>
                  {level.label}
                </span>
                <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium border bg-muted text-muted-foreground border-border">
                  {t(RISK_STATUS_LABEL_KEY[risk.status])}
                </span>
              </div>
            </div>
            <Button size="sm" variant="outline" className="shrink-0 mt-0.5" onClick={() => { onEdit(risk); onClose(); }}>
              <Edit2 className="h-3.5 w-3.5 mr-1.5" />{t('common:edit')}
            </Button>
          </div>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 py-2">
          <Field label={t('common:category')} value={t(CATEGORY_LABEL_KEY[risk.category] ?? 'registers:riskCategoryGeneral')} />
          <Field label={t('common:status')} value={t(RISK_STATUS_LABEL_KEY[risk.status])} />
          <Field label={t('common:owner')} value={risk.owner} />
          <Field label={t('registers:riskScoreColumn')} value={`${risk.riskScore}/25 — ${level.label}`} />
          <Field label={t('registers:riskLikelihoodColumn')} value={`${risk.likelihood}/5`} />
          <Field label={t('registers:riskImpactColumn')} value={`${risk.impact}/5`} />
          <Field label={t('common:created')} value={formatDate(risk.createdAt)} />
          <Field label={t('common:description')} value={risk.description} block />
          <Field label={t('registers:mitigationPlanFieldLabel')} value={risk.mitigation} block />
        </div>
        <RelatedItemsSection type="risk-tasks" riskTitle={risk.title} projectId={risk.projectId} />
        <ChainSuggestionBanner suggestions={getRiskChainSuggestions(risk)} />
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

interface Props {
  projectId?: string;
}

export function RiskRegister({ projectId }: Props) {
  const { t } = useTranslation(['registers', 'common']);
  const [risks, setRisks] = useState<Risk[]>([]);
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [selectedProject, setSelectedProject] = useState(projectId || 'all');
  const [showForm, setShowForm] = useState(false);
  const [editingRisk, setEditingRisk] = useState<Risk | null>(null);
  const [viewing, setViewing] = useState<Risk | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Risk | null>(null);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const { success: toastSuccess, error: toastError } = useToast();

  const load = useCallback(async () => {
    const pid = selectedProject === 'all' ? undefined : selectedProject || undefined;
    const data = await tauriAdapter.invoke<Risk[]>('risk:list', pid ? { projectId: pid } : {});
    setRisks(data || []);
  }, [selectedProject]);

  useEffect(() => {
    if (!projectId) {
      tauriAdapter.invoke<any[]>('project:list', undefined).then((p) => setProjects(p || []));
    }
    load();
  }, [load, projectId]);

  useEffect(() => {
    const handler = (e: Event) => {
      const { type } = (e as CustomEvent<DataChangedDetail>).detail;
      if (type === 'risk' || type === 'all') load();
    };
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [load]);

  // Clear selection when filter changes
  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterStatus, selectedProject]);

  // Stage 2 — tell Atlas which Risk is open/selected so "this Risk" grounds
  // deterministically. CONTEXT only: writes still resolve and gate. A CLOSED
  // detail dialog CLEARS the kind (a dismissed row must not linger as a target),
  // and the page's unmount clears it too, so grounding cannot survive the
  // surface that established it. `scopeTurnContext` additionally fails closed
  // when no active project is known or the project differs.
  useEffect(() => {
    const store = useAtlasContextStore.getState();
    if (viewing) {
      store.publishCurrentObject({
        kind: 'risk',
        id: viewing.id,
        projectId: viewing.projectId,
        title: viewing.title,
        source: 'open',
      });
    } else {
      store.clearCurrentObject('risk');
    }
    const selected = risks
      .filter((r) => selectedIds.has(r.id))
      .map((r) => ({
        kind: 'risk' as const,
        id: r.id,
        projectId: r.projectId,
        title: r.title,
        source: 'selected' as const,
      }));
    store.setSelectedObjectsForKind('risk', selected);
    // The surface's project: the open row's, else a single selected row's. On a
    // standalone /risks route (no /projects/:id) this is what lets the Atlas
    // drawer ground the row instead of failing closed; with nothing open or
    // selected it clears, so no target survives the surface.
    const surfaceProject = viewing?.projectId ?? (selected.length === 1 ? selected[0].projectId : null);
    store.setSurfaceProject(surfaceProject ?? null);
  }, [viewing, selectedIds, risks]);

  // Leaving the page invalidates the grounding it published (kind-scoped, so
  // another register's selection is untouched).
  useEffect(
    () => () => {
      const store = useAtlasContextStore.getState();
      store.clearKind('risk');
      store.setSurfaceProject(null);
    },
    []
  );

  const handleSave = async (data: Partial<Risk>) => {
    try {
      if (editingRisk) {
        await tauriAdapter.invoke('risk:update', { id: editingRisk.id, data });
        emitDataChanged({ type: 'risk', action: 'update', id: editingRisk.id, projectId: editingRisk.projectId });
        toastSuccess(t('registers:riskUpdated'));
      } else {
        // A risk created while the filter says "All projects" has no project to
        // belong to. Writing `projectId: ''` produced a row that no project
        // register, no Pulse and no hand-over could ever show — invisible, and
        // therefore effectively lost. Refuse instead of inventing an owner.
        const targetProjectId = (data.projectId || '').trim();
        if (!targetProjectId) {
          toastError(t('registers:riskProjectRequiredTitle'), t('registers:riskProjectRequiredDetail'));
          return;
        }
        const created = await tauriAdapter.invoke<any>('risk:create', { data });
        emitDataChanged({ type: 'risk', action: 'create', id: created?.id || '', projectId: data.projectId });
        toastSuccess(t('registers:riskAdded'));
      }
      setShowForm(false);
      setEditingRisk(null);
      load();
    } catch (e: any) {
      toastError(t('common:error'), e.message);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    await tauriAdapter.invoke('risk:delete', { id: deleteTarget.id });
    emitDataChanged({ type: 'risk', action: 'delete', id: deleteTarget.id, projectId: deleteTarget.projectId });
    setDeleteTarget(null);
    load();
    toastSuccess(t('registers:riskRemoved'));
  };

  const { parked, showParked } = useProjectVisibility(projects);
  const projectOptionLabel = useProjectOptionLabel();
  const visibility = partitionByProjectVisibility(risks, (row) => row.projectId, parked, { showParked, explicitProjectId: projectId || selectedProject });
  const inView = visibility.visible;

  const filtered = inView.filter((r) =>
    filterStatus === 'all' ? true : r.status === filterStatus
  );

  const allSelected = filtered.length > 0 && filtered.every((r) => selectedIds.has(r.id));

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
      const outcome = await applyToSelection(selectedIds, (id) =>
        tauriAdapter.invoke('risk:update', { id, data: { status } })
      );
      // Per-row events with the real id and the before/after status, so a
      // Mission watching one of these risks sees the transition. A single
      // `id: ''` update told every listener nothing.
      const attempted = [...selectedIds];
      const succeededIds = attempted.filter((id) => !outcome.failedIds.includes(id));
      for (const id of succeededIds) {
        const before = risks.find((r) => r.id === id);
        emitDataChanged(
          { type: 'risk', action: 'update', id, projectId: before?.projectId },
          { previous: { status: before?.status }, current: { status } }
        );
      }

      const partial = describePartialFailure(outcome);
      if (partial) {
        toastError(t('registers:bulkStatusFailed'), partial);
        setSelectedIds(new Set(outcome.failedIds));
      } else {
        toastSuccess(t('registers:bulkStatusUpdated', { status: t(RISK_STATUS_LABEL_KEY[status as RiskStatus]), n: outcome.succeeded }));
        setSelectedIds(new Set());
      }
      load();
    } finally {
      setBulkDeleting(false);
    }
  };

  // RISK_STATUSES, not the local STATUSES filter array: that one deliberately
  // omits `occurred`, but a risk that has materialised is exactly one a user
  // needs to be able to SET.
  const bulkStatusOptions = RISK_STATUSES.map((s) => ({ value: s, label: t(RISK_STATUS_LABEL_KEY[s]) }));

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setBulkDeleting(true);
    try {
      await Promise.all([...selectedIds].map((id) => tauriAdapter.invoke('risk:delete', { id })));
      emitDataChanged({ type: 'all', action: 'delete', id: '' });
      toastSuccess(selectedIds.size === 1 ? t('registers:deletedRiskCountOne', { n: selectedIds.size }) : t('registers:deletedRiskCountOther', { n: selectedIds.size }));
      setSelectedIds(new Set());
      load();
    } catch {
      toastError(t('registers:bulkDeleteRiskFailed'));
    } finally {
      setBulkDeleting(false);
    }
  };

  const summary = {
    critical: inView.filter(isCriticalOpenRisk).length,
    high:     inView.filter(isHighOpenRisk).length,
    open:     inView.filter(isOpenRisk).length,
    total:    inView.length,
  };

  return (
    <div className="space-y-4">
      <AtlasCurrentTargetChip
        projectId={projectId || (selectedProject !== 'all' ? selectedProject : undefined)}
        kinds={['risk']}
      />
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-semibold">{t('registers:riskRegisterTitle')}</h2>
          {summary.critical > 0 && (
            <Badge variant="destructive" className="text-xs">{t('registers:criticalBadgeCount', { n: summary.critical })}</Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!projectId && (
            <Select value={selectedProject} onValueChange={setSelectedProject}>
              <SelectTrigger className="h-8 w-44 text-sm"><SelectValue placeholder={t('registers:allProjectsLower')} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('registers:allProjectsLower')}</SelectItem>
                {projects.map((p) => <SelectItem key={p.id} value={p.id}>{projectOptionLabel(p)}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Select value={filterStatus} onValueChange={setFilterStatus}>
            <SelectTrigger className="h-8 w-32 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('registers:allStatusesOption')}</SelectItem>
              {STATUSES.map((s) => <SelectItem key={s} value={s}>{t(RISK_STATUS_LABEL_KEY[s])}</SelectItem>)}
            </SelectContent>
          </Select>
          {inView.length > 0 && (<>
            <Button size="sm" variant="outline" onClick={() => {
              const ok = exportRisksToCSV(inView, projects.find((p) => p.id === selectedProject)?.name || t('registers:allProjectsLower'), t);
              if (ok) toastSuccess(inView.length === 1 ? t('registers:exportedRiskCountOne', { n: inView.length }) : t('registers:exportedRiskCountOther', { n: inView.length })); else toastError(t('registers:csvExportFailed'));
            }}>
              <Download className="h-3.5 w-3.5 mr-1" /> CSV
            </Button>
            <Button size="sm" variant="outline" onClick={() => {
              const ok = printRiskRegister(inView, projects.find((p) => p.id === selectedProject)?.name || t('registers:allProjectsLower'), t);
              if (ok) toastSuccess(t('registers:reportSentToPrinter')); else toastError(t('registers:printDialogFailed'));
            }}>
              <Printer className="h-3.5 w-3.5 mr-1" /> {t('registers:printButton')}
            </Button>
          </>)}
          <Button size="sm" onClick={() => { setEditingRisk(null); setShowForm(true); }}>
            <Plus className="h-3.5 w-3.5 mr-1" /> {t('registers:addRisk')}
          </Button>
        </div>
      </div>

      <ParkedProjectsNotice hiddenCount={visibility.hiddenCount} hasParked={parked.size > 0} />

      {/* Summary strip */}
      {inView.length > 0 && (
        <div className="grid grid-cols-4 gap-2 text-center">
          {[
            { label: t('common:total'), value: summary.total, color: 'text-foreground' },
            { label: t('registers:riskStatusOpen'), value: summary.open, color: 'text-amber-400' },
            { label: `${t('registers:riskLevelHigh')}+`, value: summary.high, color: 'text-orange-400' },
            { label: t('registers:riskLevelCritical'), value: summary.critical, color: 'text-red-400' },
          ].map((s) => (
            <Card key={s.label} className="py-2">
              <p className={`text-xl font-bold ${s.color}`}>{s.value}</p>
              <p className="text-xs text-muted-foreground">{s.label}</p>
            </Card>
          ))}
        </div>
      )}

      {/* Add/Edit form */}
      {(showForm || editingRisk) && (
        <RiskForm
          projectId={(selectedProject === 'all' ? '' : selectedProject) || projectId || ''}
          initial={editingRisk || undefined}
          onSave={handleSave}
          onCancel={() => { setShowForm(false); setEditingRisk(null); }}
        />
      )}

      {/* Risk list */}
      {filtered.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">
            <Shield className="h-8 w-8 mx-auto mb-3 opacity-30" />
            <p className="text-sm">{risks.length === 0 ? t('registers:noRisksLoggedEmpty') : t('registers:noRisksMatchFilter')}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {/* Bulk action bar */}
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              className="rounded border-border"
              checked={allSelected}
              onChange={toggleSelectAll}
              aria-label={t('registers:selectAllRisksAria')}
            />
            <span className="text-xs text-muted-foreground flex-1">
              {filtered.length === 1 ? t('registers:riskCountFilteredOne', { n: filtered.length }) : t('registers:riskCountFilteredOther', { n: filtered.length })}
            </span>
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
          </div>

          {filtered.map((risk) => {
            const level = riskLevel(risk.riskScore, t);
            return (
              <div key={risk.id} className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-3 rounded border-border"
                  checked={selectedIds.has(risk.id)}
                  onChange={() => {
                    const next = new Set(selectedIds);
                    next.has(risk.id) ? next.delete(risk.id) : next.add(risk.id);
                    setSelectedIds(next);
                  }}
                  aria-label={t('registers:selectRiskAria', { title: risk.title })}
                />
                <Card className={`flex-1 border ${level.bg}`}>
                <CardContent className="py-3 px-4">
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0 cursor-pointer" onClick={() => setViewing(risk)}>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-xs font-bold uppercase tracking-wide ${level.color}`}>
                          {level.label} · {risk.riskScore}
                        </span>
                        <Badge variant="outline" className="text-xs py-0">{t(CATEGORY_LABEL_KEY[risk.category] ?? 'registers:riskCategoryGeneral')}</Badge>
                        <Badge variant={isOpenRisk(risk) ? 'secondary' : 'outline'} className="text-xs py-0">
                          {t(RISK_STATUS_LABEL_KEY[risk.status])}
                        </Badge>
                        {risk.owner && <span className="text-xs text-muted-foreground">@ {risk.owner}</span>}
                      </div>
                      <p className="font-medium text-sm mt-0.5">{risk.title}</p>
                      {risk.description && (
                        <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{risk.description}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button variant="ghost" size="icon" className="h-6 w-6"
                        onClick={(e) => { e.stopPropagation(); setEditingRisk(risk); setShowForm(false); }}>
                        <Edit3 className="h-3 w-3" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-6 w-6 text-destructive hover:text-destructive"
                        onClick={(e) => { e.stopPropagation(); setDeleteTarget(risk); }}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
                </Card>
              </div>
            );
          })}
        </div>
      )}

      <RiskDetailDialog risk={viewing} onClose={() => setViewing(null)} onEdit={(r) => { setViewing(null); setEditingRisk(r); setShowForm(false); }} />

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title={t('registers:deleteRiskTitle')}
        description={t('registers:deleteRiskConfirmDescription', { title: deleteTarget?.title })}
        onConfirm={handleDelete}
      />
    </div>
  );
}
