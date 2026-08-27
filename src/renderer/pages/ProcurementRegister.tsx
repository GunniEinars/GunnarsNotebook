/**
 * Procurement (Útboð) Register — tender / bid-management tracker.
 *
 * Two-level register: procurement packages (the tender work package, linked to a GN
 * project) → bidders (companies invited to bid). Each package and bidder carries a LIVE
 * traffic-light (computed in `lib/procurement/trafficLight.ts`, never stored) driven by
 * bid validity, close dates and award status. Persisted to SQLite (schema v22) via the
 * procurementPackage:* / procurementBidder:* IPC. Atlas observes the same risk signals.
 */

import { useState, useEffect, useCallback, Fragment } from 'react';
import { downloadCSV, printHtmlReport } from '../lib/exportUtils';
import {
  Plus, Edit2, Trash2, X, Download, Printer, Gavel, ChevronRight, ChevronDown,
  Users as UsersIcon, ListChecks,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import { useToast } from '../components/ui/toast';
import { DatePicker } from '../components/ui/date-picker';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '../components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '../components/ui/select';
import { ipc } from '../lib/ipc';
import { emitDataChanged, DATA_CHANGED_EVENT, DataChangedDetail } from '../lib/toolExecutor';
import type { Project } from '@/shared/types';
import type { ProjectContact } from '../lib/bindings';
import {
  PACKAGE_STATUSES, BIDDER_STATUSES,
  toProcPackage, toProcBidder,
  calculatePackageTrafficLight, calculateBidderTrafficLight,
  calculateProcurementKPIs, TRAFFIC_LIGHT_CLASS,
  type ProcPackage, type ProcBidder, type TrafficLight,
} from '../lib/procurement';
import { PackageDetailDialog } from '../components/procurement/PackageDetailDialog';
import { formatDate } from '../lib/dateFormat';
import { formatCurrency } from '../lib/currencyFormat';

// ── Display config ──────────────────────────────────────────────────────────────

const PACKAGE_STATUS_COLOR: Record<string, string> = {
  Planning: 'bg-gray-100 text-gray-700 border-gray-300 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-600',
  'Pre-Bid': 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600',
  Bidding: 'bg-blue-100 text-blue-700 border-blue-300 dark:bg-blue-900/40 dark:text-blue-300 dark:border-blue-700',
  Evaluation: 'bg-amber-100 text-amber-700 border-amber-300 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-700',
  Award: 'bg-violet-100 text-violet-700 border-violet-300 dark:bg-violet-900/40 dark:text-violet-300 dark:border-violet-700',
  Contract: 'bg-teal-100 text-teal-700 border-teal-300 dark:bg-teal-900/40 dark:text-teal-300 dark:border-teal-700',
  Complete: 'bg-green-100 text-green-700 border-green-300 dark:bg-green-900/40 dark:text-green-300 dark:border-green-700',
  'On Hold': 'bg-orange-100 text-orange-700 border-orange-300 dark:bg-orange-900/40 dark:text-orange-300 dark:border-orange-700',
  Cancelled: 'bg-red-100 text-red-700 border-red-300 dark:bg-red-900/40 dark:text-red-300 dark:border-red-700',
};

const TL_DOT: Record<TrafficLight, string> = { red: 'bg-red-500', yellow: 'bg-amber-500', green: 'bg-green-500' };

const fmtDate = (ms?: number | null) => (ms ? formatDate(ms) : '—');
const fmtMoney = (v?: number | null, ccy = 'ISK') => formatCurrency(v, ccy);

function TrafficLightBadge({ status, reason }: { status: TrafficLight; reason: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium border ${TRAFFIC_LIGHT_CLASS[status]}`} title={reason}>
      <span className={`h-2 w-2 rounded-full ${TL_DOT[status]}`} />
      {reason}
    </span>
  );
}

// ── Package form ──────────────────────────────────────────────────────────────

function PackageForm({
  initial, projects, fixedProjectId, onSave, onCancel,
}: {
  initial?: Partial<ProcPackage>;
  projects: Project[];
  fixedProjectId?: string;
  onSave: (data: Partial<ProcPackage>) => Promise<void>;
  onCancel: () => void;
}) {
  const toast = useToast();
  const [projectId, setProjectId] = useState(fixedProjectId || initial?.projectId || '');
  const [packageNo, setPackageNo] = useState(initial?.packageNo || '');
  const [name, setName] = useState(initial?.name || '');
  const [category, setCategory] = useState(initial?.category || 'general');
  const [respLead, setRespLead] = useState(initial?.respLead || '');
  const [status, setStatus] = useState(initial?.status || 'Planning');
  const [estimatedValue, setEstimatedValue] = useState(initial?.estimatedValue != null ? String(initial.estimatedValue) : '');
  const [currency, setCurrency] = useState(initial?.currency || 'ISK');
  const [description, setDescription] = useState(initial?.description || '');
  const [bidInvitationDate, setBidInvitationDate] = useState<Date | undefined>(initial?.bidInvitationDate ? new Date(initial.bidInvitationDate) : undefined);
  const [bidCloseDate, setBidCloseDate] = useState<Date | undefined>(initial?.bidCloseDate ? new Date(initial.bidCloseDate) : undefined);
  const [extensionDate, setExtensionDate] = useState<Date | undefined>(initial?.extensionDate ? new Date(initial.extensionDate) : undefined);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { toast.error('Package name is required'); return; }
    if (!projectId) { toast.error('Project is required'); return; }
    setSaving(true);
    try {
      await onSave({
        projectId, packageNo, name, category, respLead, status,
        estimatedValue: estimatedValue ? Number(estimatedValue) : null,
        currency, description,
        bidInvitationDate: bidInvitationDate ? bidInvitationDate.getTime() : null,
        bidCloseDate: bidCloseDate ? bidCloseDate.getTime() : null,
        extensionDate: extensionDate ? extensionDate.getTime() : null,
      });
    } finally { setSaving(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        {!fixedProjectId && (
          <div className="col-span-2 space-y-1.5">
            <Label>Project *</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger><SelectValue placeholder="Select project" /></SelectTrigger>
              <SelectContent>
                {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="pkgNo">Package No.</Label>
          <Input id="pkgNo" value={packageNo} onChange={e => setPackageNo(e.target.value)} placeholder="02-02" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cat">Category</Label>
          <Input id="cat" value={category} onChange={e => setCategory(e.target.value)} placeholder="Water / Power / …" />
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="pname">Name *</Label>
          <Input id="pname" value={name} onChange={e => setName(e.target.value)} placeholder="Borehole Pumps" required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="lead">Responsible Lead</Label>
          <Input id="lead" value={respLead} onChange={e => setRespLead(e.target.value)} placeholder="Sindri" />
        </div>
        <div className="space-y-1.5">
          <Label>Status</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {PACKAGE_STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="val">Estimated Value</Label>
          <Input id="val" type="number" value={estimatedValue} onChange={e => setEstimatedValue(e.target.value)} placeholder="0" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ccy">Currency</Label>
          <Input id="ccy" value={currency} onChange={e => setCurrency(e.target.value)} placeholder="ISK" />
        </div>
        <div className="space-y-1.5">
          <Label>Bid Invitation</Label>
          <DatePicker date={bidInvitationDate} setDate={setBidInvitationDate} />
        </div>
        <div className="space-y-1.5">
          <Label>Bid Close</Label>
          <DatePicker date={bidCloseDate} setDate={setBidCloseDate} />
        </div>
        <div className="space-y-1.5">
          <Label>Extension (if any)</Label>
          <DatePicker date={extensionDate} setDate={setExtensionDate} />
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="pdesc">Description</Label>
          <Textarea id="pdesc" value={description} onChange={e => setDescription(e.target.value)} rows={2} />
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving ? 'Saving…' : initial?.id ? 'Update' : 'Create'}</Button>
      </DialogFooter>
    </form>
  );
}

// ── Bidder form ──────────────────────────────────────────────────────────────

function BidderForm({
  initial, contacts, onSave, onCancel,
}: {
  initial?: Partial<ProcBidder>;
  contacts: ProjectContact[];
  onSave: (data: Partial<ProcBidder>) => Promise<void>;
  onCancel: () => void;
}) {
  const toast = useToast();
  const [companyName, setCompanyName] = useState(initial?.companyName || '');
  const [contactPerson, setContactPerson] = useState(initial?.contactPerson || '');
  const [email, setEmail] = useState(initial?.email || '');
  const [phone, setPhone] = useState(initial?.phone || '');
  const [contactId, setContactId] = useState<string | null>(initial?.contactId ?? null);
  const [status, setStatus] = useState(initial?.status || 'Invited');
  const [bidAmount, setBidAmount] = useState(initial?.bidAmount != null ? String(initial.bidAmount) : '');
  const [currency, setCurrency] = useState(initial?.currency || 'ISK');
  const [bidSubmittedDate, setBidSubmittedDate] = useState<Date | undefined>(initial?.bidSubmittedDate ? new Date(initial.bidSubmittedDate) : undefined);
  const [originalBidValidity, setOriginalBidValidity] = useState<Date | undefined>(initial?.originalBidValidity ? new Date(initial.originalBidValidity) : undefined);
  const [notes, setNotes] = useState(initial?.notes || '');
  const [saving, setSaving] = useState(false);

  const onPickContact = (id: string) => {
    if (id === 'none') { setContactId(null); return; }
    const c = contacts.find(ct => ct.id === id);
    if (!c) return;
    setContactId(c.id);
    if (c.company) setCompanyName(c.company);
    else if (c.name && !companyName) setCompanyName(c.name);
    if (c.name) setContactPerson(c.name);
    if (c.email) setEmail(c.email);
    if (c.phone) setPhone(c.phone);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyName.trim()) { toast.error('Company name is required'); return; }
    setSaving(true);
    try {
      await onSave({
        companyName, contactPerson, email, phone, contactId, status,
        bidAmount: bidAmount ? Number(bidAmount) : null, currency,
        bidSubmittedDate: bidSubmittedDate ? bidSubmittedDate.getTime() : null,
        originalBidValidity: originalBidValidity ? originalBidValidity.getTime() : null,
        notes,
      });
    } finally { setSaving(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        {contacts.length > 0 && (
          <div className="col-span-2 space-y-1.5">
            <Label>Link from Contacts</Label>
            <Select value={contactId ?? 'none'} onValueChange={onPickContact}>
              <SelectTrigger><SelectValue placeholder="Pick a contact to autofill (optional)" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">— None / enter manually —</SelectItem>
                {contacts.map(c => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.company || c.name}{c.company && c.name ? ` · ${c.name}` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="co">Company *</Label>
          <Input id="co" value={companyName} onChange={e => setCompanyName(e.target.value)} placeholder="BEST Transformers ehf." required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cp">Contact Person</Label>
          <Input id="cp" value={contactPerson} onChange={e => setContactPerson(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Status</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {BIDDER_STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="em">Email</Label>
          <Input id="em" type="email" value={email} onChange={e => setEmail(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ph">Phone</Label>
          <Input id="ph" value={phone} onChange={e => setPhone(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="amt">Bid Amount</Label>
          <Input id="amt" type="number" value={bidAmount} onChange={e => setBidAmount(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bccy">Currency</Label>
          <Input id="bccy" value={currency} onChange={e => setCurrency(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Bid Submitted</Label>
          <DatePicker date={bidSubmittedDate} setDate={setBidSubmittedDate} />
        </div>
        <div className="space-y-1.5">
          <Label>Bid Validity (until)</Label>
          <DatePicker date={originalBidValidity} setDate={setOriginalBidValidity} />
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="bnotes">Notes</Label>
          <Textarea id="bnotes" value={notes} onChange={e => setNotes(e.target.value)} rows={2} />
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving ? 'Saving…' : initial?.id ? 'Update' : 'Add Bidder'}</Button>
      </DialogFooter>
    </form>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

interface Props { projectId?: string; }

export function ProcurementRegister({ projectId: fixedProjectId }: Props = {}) {
  const toast = useToast();
  const [packages, setPackages] = useState<ProcPackage[]>([]);
  const [bidders, setBidders] = useState<ProcBidder[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [contacts, setContacts] = useState<ProjectContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const [pkgFormOpen, setPkgFormOpen] = useState(false);
  const [editingPkg, setEditingPkg] = useState<ProcPackage | null>(null);
  const [deletingPkg, setDeletingPkg] = useState<ProcPackage | null>(null);

  const [bidderForPkg, setBidderForPkg] = useState<ProcPackage | null>(null);
  const [editingBidder, setEditingBidder] = useState<ProcBidder | null>(null);
  const [deletingBidder, setDeletingBidder] = useState<ProcBidder | null>(null);
  const [detailPkgId, setDetailPkgId] = useState<string | null>(null);

  const [projectFilter, setProjectFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [pkgs, bids, projs, cons] = await Promise.all([
        ipc.procurement.package.list(fixedProjectId),
        ipc.procurement.bidder.list(fixedProjectId ? { projectId: fixedProjectId } : undefined),
        ipc.project.list<Project[]>(),
        ipc.contact.list<ProjectContact[]>(),
      ]);
      const projMap = Object.fromEntries((projs || []).map((p: Project) => [p.id, p.name]));
      setPackages((pkgs || []).map(p => toProcPackage(p, projMap[p.projectId] || p.projectId)));
      setBidders((bids || []).map(toProcBidder));
      setProjects(projs || []);
      setContacts(cons || []);
    } catch { toast.error('Failed to load procurement data'); }
    finally { setLoading(false); }
  }, [fixedProjectId]);

  useEffect(() => {
    loadData();
    const handler = (e: Event) => {
      const { type } = (e as CustomEvent<DataChangedDetail>).detail;
      if (type === 'procurement' || type === 'all') loadData();
    };
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [loadData]);

  const biddersFor = useCallback((pkgId: string) => bidders.filter(b => b.packageId === pkgId), [bidders]);

  const filtered = packages.filter(p => {
    if (projectFilter !== 'all' && p.projectId !== projectFilter) return false;
    if (statusFilter !== 'all' && p.status !== statusFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return p.name.toLowerCase().includes(q) ||
        p.packageNo.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.respLead.toLowerCase().includes(q);
    }
    return true;
  });

  const kpis = calculateProcurementKPIs(packages, bidders);

  const toggleExpand = (id: string) =>
    setExpanded(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  // ── Package CRUD ──
  const createPackage = async (data: Partial<ProcPackage>) => {
    try {
      const r = await ipc.procurement.package.create(data);
      emitDataChanged({ type: 'procurement', action: 'create', id: r.id, projectId: r.projectId });
      toast.success(`Package "${data.name}" created`);
      setPkgFormOpen(false);
      loadData();
    } catch (e) { toast.error(`Failed: ${e}`); throw e; }
  };
  const updatePackage = async (data: Partial<ProcPackage>) => {
    if (!editingPkg) return;
    try {
      await ipc.procurement.package.update(editingPkg.id, data);
      emitDataChanged({ type: 'procurement', action: 'update', id: editingPkg.id, projectId: editingPkg.projectId });
      toast.success('Package updated');
      setEditingPkg(null);
      loadData();
    } catch (e) { toast.error(`Failed: ${e}`); throw e; }
  };
  const deletePackage = async () => {
    if (!deletingPkg) return;
    try {
      await ipc.procurement.package.delete(deletingPkg.id);
      emitDataChanged({ type: 'procurement', action: 'delete', id: deletingPkg.id, projectId: deletingPkg.projectId });
      toast.success('Package deleted');
      setDeletingPkg(null);
      loadData();
    } catch (e) { toast.error(`Failed: ${e}`); }
  };

  // ── Bidder CRUD ──
  const createBidder = async (data: Partial<ProcBidder>) => {
    if (!bidderForPkg) return;
    try {
      const r = await ipc.procurement.bidder.create({ ...data, packageId: bidderForPkg.id, projectId: bidderForPkg.projectId });
      emitDataChanged({ type: 'procurement', action: 'create', id: r.id, projectId: bidderForPkg.projectId });
      toast.success(`Bidder "${data.companyName}" added`);
      setBidderForPkg(null);
      setExpanded(prev => new Set(prev).add(bidderForPkg.id));
      loadData();
    } catch (e) { toast.error(`Failed: ${e}`); throw e; }
  };
  const updateBidder = async (data: Partial<ProcBidder>) => {
    if (!editingBidder) return;
    try {
      await ipc.procurement.bidder.update(editingBidder.id, data);
      emitDataChanged({ type: 'procurement', action: 'update', id: editingBidder.id, projectId: editingBidder.projectId });
      toast.success('Bidder updated');
      setEditingBidder(null);
      loadData();
    } catch (e) { toast.error(`Failed: ${e}`); throw e; }
  };
  const deleteBidder = async () => {
    if (!deletingBidder) return;
    try {
      await ipc.procurement.bidder.delete(deletingBidder.id);
      emitDataChanged({ type: 'procurement', action: 'delete', id: deletingBidder.id, projectId: deletingBidder.projectId });
      toast.success('Bidder removed');
      setDeletingBidder(null);
      loadData();
    } catch (e) { toast.error(`Failed: ${e}`); }
  };

  // ── Export ──
  const exportCSV = () => {
    const rows: string[][] = [];
    for (const p of filtered) {
      const pkgBidders = biddersFor(p.id);
      const tl = calculatePackageTrafficLight(p, pkgBidders);
      if (pkgBidders.length === 0) {
        rows.push([p.packageNo, p.name, p.category, p.status, tl.status, '', '', '', fmtDate(p.bidCloseDate), '']);
      }
      for (const b of pkgBidders) {
        const btl = calculateBidderTrafficLight(b, p);
        rows.push([
          p.packageNo, p.name, p.category, p.status, btl.status,
          b.companyName, b.status, fmtMoney(b.bidAmount, b.currency),
          fmtDate(p.bidCloseDate), fmtDate(b.originalBidValidity),
        ]);
      }
    }
    downloadCSV(
      ['Pkg No', 'Package', 'Category', 'Pkg Status', 'Risk', 'Bidder', 'Bidder Status', 'Bid Amount', 'Bid Close', 'Validity'],
      rows, 'procurement.csv',
    );
    toast.success('CSV exported');
  };

  const handlePrint = () => {
    const body = filtered.map(p => {
      const pkgBidders = biddersFor(p.id);
      const tl = calculatePackageTrafficLight(p, pkgBidders);
      const bidderRows = pkgBidders.map(b => {
        const btl = calculateBidderTrafficLight(b, p);
        return `<tr>
          <td></td><td>${b.companyName}</td><td>${b.status}</td>
          <td>${fmtMoney(b.bidAmount, b.currency)}</td>
          <td>${fmtDate(b.originalBidValidity)}</td>
          <td class="tl-${btl.status}">${btl.reason}</td>
        </tr>`;
      }).join('');
      return `<tr class="pkg">
          <td><b>${p.packageNo}</b></td>
          <td colspan="2"><b>${p.name}</b> <span class="muted">${p.category} · ${p.respLead}</span></td>
          <td>${p.status}</td>
          <td>${fmtDate(p.bidCloseDate)}</td>
          <td class="tl-${tl.status}">${tl.reason}</td>
        </tr>${bidderRows}`;
    }).join('');

    const html = `<!DOCTYPE html><html><head><title>Procurement Register</title>
<style>
  @page{margin:0}body{margin:16mm;font-family:Arial,sans-serif;font-size:11px}
  h1{font-size:16px;margin-bottom:4px}p{color:#666;margin:0 0 12px}
  table{width:100%;border-collapse:collapse}
  th{background:#1e293b;color:white;padding:6px 8px;text-align:left;font-size:10px}
  td{padding:5px 8px;border-bottom:1px solid #e2e8f0;font-size:10px}
  tr.pkg td{background:#f1f5f9;border-top:2px solid #cbd5e1}
  .muted{color:#64748b;font-weight:400}
  .tl-red{color:#dc2626;font-weight:700}.tl-yellow{color:#d97706;font-weight:600}.tl-green{color:#16a34a}
</style></head><body>
<h1>Procurement Register${fixedProjectId && packages[0] ? ` — ${packages[0].projectName}` : ''}</h1>
<p>Generated ${formatDate(Date.now())} · ${filtered.length} packages · ${kpis.packagesAtRisk} at risk · ${kpis.bidsExpiringIn14Days} bids expiring ≤14d</p>
<table><thead><tr>
  <th>No.</th><th>Package / Bidder</th><th>Status</th><th>Bid Amount / Lead</th><th>Close / Validity</th><th>Status</th>
</tr></thead><tbody>${body}</tbody></table></body></html>`;
    printHtmlReport(html);
    toast.success('Sent to printer');
  };

  return (
    <div className="space-y-5">
      {!fixedProjectId && (
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <Gavel className="h-6 w-6 text-primary" />
              Procurement — Útboð
            </h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              Tender packages, bidders and live bid-validity tracking
            </p>
          </div>
          <Button onClick={() => setPkgFormOpen(true)} className="gap-2">
            <Plus className="h-4 w-4" />New Package
          </Button>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-4 gap-3">
        {[
          { label: 'Packages', value: kpis.totalPackages, cls: '' },
          { label: 'At Risk', value: kpis.packagesAtRisk, cls: kpis.packagesAtRisk > 0 ? 'border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30' : '' },
          { label: 'Bids Expiring ≤14d', value: kpis.bidsExpiringIn14Days, cls: kpis.bidsExpiringIn14Days > 0 ? 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30' : '' },
          { label: 'Pending Queries', value: kpis.pendingQueries, cls: kpis.overdueQueries > 0 ? 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30' : '' },
        ].map(stat => (
          <div key={stat.label} className={`rounded-lg border p-3 text-center ${stat.cls}`}>
            <div className="text-2xl font-bold">{stat.value}</div>
            <div className="text-xs text-muted-foreground">{stat.label}</div>
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-2 flex-wrap">
        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search packages…" className="h-9 w-60" />
        {!fixedProjectId && (
          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger className="h-9 w-44"><SelectValue placeholder="All Projects" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Projects</SelectItem>
              {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="h-9 w-44"><SelectValue placeholder="All Statuses" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            {PACKAGE_STATUSES.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        {(projectFilter !== 'all' || statusFilter !== 'all' || search) && (
          <Button variant="ghost" size="sm" onClick={() => { setProjectFilter('all'); setStatusFilter('all'); setSearch(''); }} className="h-9 gap-1">
            <X className="h-3 w-3" />Clear
          </Button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{filtered.length} of {packages.length}</span>
          <Button variant="outline" size="sm" onClick={exportCSV} className="gap-1.5"><Download className="h-4 w-4" />CSV</Button>
          <Button variant="outline" size="sm" onClick={handlePrint} className="gap-1.5"><Printer className="h-4 w-4" />Print</Button>
          {fixedProjectId && <Button size="sm" onClick={() => setPkgFormOpen(true)} className="gap-1.5"><Plus className="h-4 w-4" />New</Button>}
        </div>
      </div>

      {/* Table */}
      {loading ? (
        <div className="text-center py-10 text-muted-foreground text-sm">Loading…</div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground text-sm">
          {packages.length === 0 ? 'No procurement packages yet — create the first tender package.' : 'No packages match your filters.'}
        </div>
      ) : (
        <div className="rounded-lg border overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/60">
              <tr className="text-xs text-muted-foreground font-semibold uppercase tracking-wide">
                <th className="text-left p-3 w-8"></th>
                <th className="text-left p-3">Package</th>
                <th className="text-left p-3">Status</th>
                <th className="text-left p-3">Bidders</th>
                <th className="text-left p-3">Bid Close</th>
                <th className="text-left p-3">Risk</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(p => {
                const pkgBidders = biddersFor(p.id);
                const tl = calculatePackageTrafficLight(p, pkgBidders);
                const isOpen = expanded.has(p.id);
                return (
                  <Fragment key={p.id}>
                    <tr className="border-t border-border hover:bg-muted/30 transition-colors">
                      <td className="p-3">
                        <button onClick={() => toggleExpand(p.id)} className="text-muted-foreground hover:text-foreground" aria-label="Toggle bidders">
                          {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                      </td>
                      <td className="p-3">
                        <div className="font-medium">{p.packageNo ? `${p.packageNo} — ` : ''}{p.name}</div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {p.category}{p.respLead ? ` · ${p.respLead}` : ''}{!fixedProjectId && p.projectName ? ` · ${p.projectName}` : ''}
                          {p.estimatedValue != null ? ` · ${fmtMoney(p.estimatedValue, p.currency)}` : ''}
                        </div>
                      </td>
                      <td className="p-3">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium border ${PACKAGE_STATUS_COLOR[p.status] || PACKAGE_STATUS_COLOR.Planning}`}>{p.status}</span>
                      </td>
                      <td className="p-3 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1"><UsersIcon className="h-3 w-3" />{pkgBidders.length}</span>
                      </td>
                      <td className="p-3 text-xs">{fmtDate(p.extensionDate ?? p.bidCloseDate)}{p.extensionDate ? ' (ext.)' : ''}</td>
                      <td className="p-3"><TrafficLightBadge status={tl.status} reason={tl.reason} /></td>
                      <td className="p-3">
                        <div className="flex items-center gap-1 justify-end">
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs gap-1" onClick={() => setBidderForPkg(p)}>
                            <Plus className="h-3 w-3" />Bidder
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 w-7 p-0" title="Queries, addenda & chains" onClick={() => setDetailPkgId(p.id)}>
                            <ListChecks className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => setEditingPkg(p)}>
                            <Edit2 className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive hover:text-destructive" onClick={() => setDeletingPkg(p)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-muted/20">
                        <td></td>
                        <td colSpan={6} className="p-3">
                          {pkgBidders.length === 0 ? (
                            <div className="text-xs text-muted-foreground py-2">No bidders yet — add the first invited company.</div>
                          ) : (
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="text-muted-foreground">
                                  <th className="text-left py-1.5">Company</th>
                                  <th className="text-left py-1.5">Status</th>
                                  <th className="text-left py-1.5">Bid Amount</th>
                                  <th className="text-left py-1.5">Submitted</th>
                                  <th className="text-left py-1.5">Validity</th>
                                  <th className="text-left py-1.5">Risk</th>
                                  <th></th>
                                </tr>
                              </thead>
                              <tbody>
                                {pkgBidders.map(b => {
                                  const btl = calculateBidderTrafficLight(b, p);
                                  return (
                                    <tr key={b.id} className="border-t border-border/50">
                                      <td className="py-1.5">
                                        <div className="font-medium">{b.companyName}</div>
                                        {b.contactPerson && <div className="text-muted-foreground">{b.contactPerson}</div>}
                                      </td>
                                      <td className="py-1.5">{b.status}</td>
                                      <td className="py-1.5">{fmtMoney(b.bidAmount, b.currency)}</td>
                                      <td className="py-1.5">{fmtDate(b.bidSubmittedDate)}</td>
                                      <td className="py-1.5">
                                        <span className={btl.status === 'red' ? 'text-red-500 font-semibold' : ''}>{fmtDate(b.originalBidValidity)}</span>
                                      </td>
                                      <td className="py-1.5">
                                        <span className={`inline-flex items-center gap-1 ${btl.status === 'red' ? 'text-red-500' : btl.status === 'yellow' ? 'text-amber-500' : 'text-green-600'}`}>
                                          <span className={`h-2 w-2 rounded-full ${TL_DOT[btl.status]}`} />{btl.reason}
                                        </span>
                                      </td>
                                      <td className="py-1.5">
                                        <div className="flex items-center gap-1 justify-end">
                                          <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={() => setEditingBidder(b)}><Edit2 className="h-3 w-3" /></Button>
                                          <Button variant="ghost" size="sm" className="h-6 w-6 p-0 text-destructive hover:text-destructive" onClick={() => setDeletingBidder(b)}><Trash2 className="h-3 w-3" /></Button>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Package create dialog */}
      <Dialog open={pkgFormOpen} onOpenChange={v => !v && setPkgFormOpen(false)}>
        <DialogContent className="sm:max-w-[620px] max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>New Procurement Package</DialogTitle></DialogHeader>
          <PackageForm projects={projects} fixedProjectId={fixedProjectId} onSave={createPackage} onCancel={() => setPkgFormOpen(false)} />
        </DialogContent>
      </Dialog>

      {/* Package edit dialog */}
      <Dialog open={!!editingPkg} onOpenChange={v => !v && setEditingPkg(null)}>
        <DialogContent className="sm:max-w-[620px] max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Edit Package</DialogTitle></DialogHeader>
          {editingPkg && <PackageForm initial={editingPkg} projects={projects} fixedProjectId={fixedProjectId} onSave={updatePackage} onCancel={() => setEditingPkg(null)} />}
        </DialogContent>
      </Dialog>

      {/* Bidder create dialog */}
      <Dialog open={!!bidderForPkg} onOpenChange={v => !v && setBidderForPkg(null)}>
        <DialogContent className="sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Add Bidder — {bidderForPkg?.name}</DialogTitle></DialogHeader>
          <BidderForm contacts={contacts} onSave={createBidder} onCancel={() => setBidderForPkg(null)} />
        </DialogContent>
      </Dialog>

      {/* Bidder edit dialog */}
      <Dialog open={!!editingBidder} onOpenChange={v => !v && setEditingBidder(null)}>
        <DialogContent className="sm:max-w-[560px] max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Edit Bidder</DialogTitle></DialogHeader>
          {editingBidder && <BidderForm initial={editingBidder} contacts={contacts} onSave={updateBidder} onCancel={() => setEditingBidder(null)} />}
        </DialogContent>
      </Dialog>

      {/* Delete confirms */}
      <ConfirmDialog
        open={!!deletingPkg}
        onOpenChange={v => !v && setDeletingPkg(null)}
        title="Delete Package"
        description={`Delete "${deletingPkg?.name}" and all its bidders? This cannot be undone.`}
        onConfirm={deletePackage}
        confirmText="Delete"
        variant="destructive"
      />
      <ConfirmDialog
        open={!!deletingBidder}
        onOpenChange={v => !v && setDeletingBidder(null)}
        title="Remove Bidder"
        description={`Remove "${deletingBidder?.companyName}" from this package?`}
        onConfirm={deleteBidder}
        confirmText="Remove"
        variant="destructive"
      />

      {/* Package detail — addenda, per-bidder queries/clarifications, chain suggestions */}
      <PackageDetailDialog
        packageId={detailPkgId}
        open={!!detailPkgId}
        onOpenChange={v => !v && setDetailPkgId(null)}
      />
    </div>
  );
}
