/**
 * Design Coordination (SamrÃ¦ming) Register â€” multi-discipline handoff tracker.
 *
 * Two-level register: milestone gates (VerkÃ­s design phases) â†’ cross-discipline
 * interfaces / handoffs ("BurÃ°ur â†’ Lagnir: gÃ¶t Ã­ plÃ¶tum before VerkhÃ¶nnun"). Each gate
 * and interface carries a LIVE traffic-light (computed in `lib/coordination/trafficLight.ts`,
 * never stored). Persisted to SQLite (schema v23) via coordinationMilestone:* /
 * coordinationInterface:* IPC. Atlas observes the same signals (Phase B).
 *
 * `fixedProjectId` embeds the register scoped to one project (ProjectDetail "SamrÃ¦ming" tab).
 */

import { useProjectVisibility } from '../store/useProjectVisibilityStore';
import { partitionByProjectVisibility } from '../lib/projectVisibility';
import { ParkedProjectsNotice, useProjectOptionLabel } from '../components/project/ParkedProjectsNotice';
import { useState, useEffect, useCallback, Fragment } from 'react';
import {
  Plus, Edit2, Trash2, Download, Printer, GitMerge, Flag, Sparkles, CheckCircle2, ArrowRight, Link2, X,
} from 'lucide-react';
import { downloadCSV, printHtmlReport } from '../lib/exportUtils';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { ConfirmDialog } from '../components/ui/confirm-dialog';
import { useToast } from '../components/ui/toast';
import { DatePicker } from '../components/ui/date-picker';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { ipc } from '../lib/ipc';
import { emitDataChanged, DATA_CHANGED_EVENT, DataChangedDetail } from '../lib/toolExecutor';
import { getCoordinationChainSuggestions, executeChainAction, type ChainSuggestion } from '../lib/registerChainService';
import type { Project } from '@/shared/types';
import {
  toCoordMilestone, toCoordInterface,
  calculateInterfaceTrafficLight, calculateGateTrafficLight, canCloseGate,
  INTERFACE_STATUSES, INTERFACE_STATUS_LABEL, MILESTONE_STATUSES, MILESTONE_STATUS_LABEL,
  TRAFFIC_LIGHT_CLASS, DEFAULT_GATE_TEMPLATE, STANDARD_BUILDING_INTERFACES, STANDARD_DISCIPLINES,
  suggestInterfacesFromMeetings, meetingRecordToSync,
  type CoordMilestone, type CoordInterface, type CoordReadiness, type TrafficLight,
  type InterfaceStatus, type MilestoneStatus, type MeetingInterfaceSuggestion,
} from '../lib/coordination';
import { CoordinationHeatmap } from '../components/coordination/CoordinationHeatmap';
import { formatDate } from '../lib/dateFormat';

const TL_DOT: Record<TrafficLight, string> = { red: 'bg-red-500', yellow: 'bg-amber-500', green: 'bg-green-500' };
const fmtDate = (ms?: number | null) => (ms ? formatDate(ms) : 'â€”');
const GATE_NONE = 'none';

function TrafficBadge({ status, reason }: { status: TrafficLight; reason: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium border ${TRAFFIC_LIGHT_CLASS[status]}`}
      title={reason}
    >
      <span className={`h-2 w-2 rounded-full ${TL_DOT[status]}`} />
      {reason}
    </span>
  );
}

// â”€â”€ Interface (handoff) form â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function InterfaceForm({
  initial, projects, gates, disciplineSuggestions, fixedProjectId, onSave, onCancel,
}: {
  initial?: Partial<CoordInterface>;
  projects: Project[];
  gates: CoordMilestone[];
  disciplineSuggestions: string[];
  fixedProjectId?: string;
  onSave: (data: Partial<CoordInterface>) => Promise<void>;
  onCancel: () => void;
}) {
  const toast = useToast();
  const [projectId, setProjectId] = useState(fixedProjectId || initial?.projectId || '');
  const [providerLabel, setProviderLabel] = useState(initial?.providerLabel || '');
  const [consumerLabel, setConsumerLabel] = useState(initial?.consumerLabel || '');
  const [title, setTitle] = useState(initial?.title || '');
  const [milestoneId, setMilestoneId] = useState(initial?.milestoneId || GATE_NONE);
  const [status, setStatus] = useState<InterfaceStatus>((initial?.status as InterfaceStatus) || 'not_started');
  const [criticality, setCriticality] = useState(String(initial?.criticality ?? 3));
  const [neededBy, setNeededBy] = useState<Date | undefined>(initial?.neededBy ? new Date(initial.neededBy) : undefined);
  const [owner, setOwner] = useState(initial?.owner || '');
  const [notes, setNotes] = useState(initial?.notes || '');
  const [saving, setSaving] = useState(false);

  const projectGates = gates.filter(g => g.projectId === (fixedProjectId || projectId));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) { toast.error('Verkefni vantar'); return; }
    if (!providerLabel.trim() || !consumerLabel.trim()) { toast.error('Grein sem afhendir og grein sem Ã¾arf verÃ°a aÃ° vera skrÃ¡Ã°ar'); return; }
    if (!title.trim()) { toast.error('Titill tengingar vantar'); return; }
    setSaving(true);
    try {
      await onSave({
        projectId,
        providerLabel: providerLabel.trim(),
        consumerLabel: consumerLabel.trim(),
        title: title.trim(),
        milestoneId: milestoneId === GATE_NONE ? null : milestoneId,
        status,
        criticality: Number(criticality) || 3,
        neededBy: neededBy ? neededBy.getTime() : null,
        owner: owner.trim(),
        notes,
      });
    } finally { setSaving(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <datalist id="coord-disciplines">
        {disciplineSuggestions.map(d => <option key={d} value={d} />)}
      </datalist>
      <div className="grid grid-cols-2 gap-4">
        {!fixedProjectId && (
          <div className="col-span-2 space-y-1.5">
            <Label>Verkefni *</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger><SelectValue placeholder="Veldu verkefni" /></SelectTrigger>
              <SelectContent>
                {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="prov">Afhendir (grein) *</Label>
          <Input id="prov" list="coord-disciplines" value={providerLabel} onChange={e => setProviderLabel(e.target.value)} placeholder="BurÃ°ur" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cons">Ãžarf (grein) *</Label>
          <Input id="cons" list="coord-disciplines" value={consumerLabel} onChange={e => setConsumerLabel(e.target.value)} placeholder="Lagnir" />
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="ititle">Tenging / afhending *</Label>
          <Input id="ititle" value={title} onChange={e => setTitle(e.target.value)} placeholder="GÃ¶t og hulsur Ã­ plÃ¶tum" />
        </div>
        <div className="space-y-1.5">
          <Label>HliÃ°</Label>
          <Select value={milestoneId} onValueChange={setMilestoneId}>
            <SelectTrigger><SelectValue placeholder="Ekkert hliÃ°" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={GATE_NONE}>Ekkert hliÃ°</SelectItem>
              {projectGates.map(g => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>StaÃ°a</Label>
          <Select value={status} onValueChange={v => setStatus(v as InterfaceStatus)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {INTERFACE_STATUSES.map(s => <SelectItem key={s} value={s}>{INTERFACE_STATUS_LABEL[s]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="crit">MikilvÃ¦gi (1â€“5)</Label>
          <Input id="crit" type="number" min={1} max={5} value={criticality} onChange={e => setCriticality(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Ãžarf fyrir (dags.)</Label>
          <DatePicker date={neededBy} setDate={setNeededBy} />
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="iowner">ÃbyrgÃ°araÃ°ili</Label>
          <Input id="iowner" value={owner} onChange={e => setOwner(e.target.value)} placeholder="Nafn" />
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="inotes">Athugasemdir</Label>
          <Textarea id="inotes" value={notes} onChange={e => setNotes(e.target.value)} rows={2} />
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>HÃ¦tta viÃ°</Button>
        <Button type="submit" disabled={saving}>{saving ? 'Vistaâ€¦' : initial?.id ? 'UppfÃ¦ra' : 'BÃºa til'}</Button>
      </DialogFooter>
    </form>
  );
}

// â”€â”€ Gate (milestone) form â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function GateForm({
  initial, projects, fixedProjectId, onSave, onCancel,
}: {
  initial?: Partial<CoordMilestone>;
  projects: Project[];
  fixedProjectId?: string;
  onSave: (data: Partial<CoordMilestone>) => Promise<void>;
  onCancel: () => void;
}) {
  const toast = useToast();
  const [projectId, setProjectId] = useState(fixedProjectId || initial?.projectId || '');
  const [name, setName] = useState(initial?.name || '');
  const [sequence, setSequence] = useState(String(initial?.sequence ?? 1));
  const [targetDate, setTargetDate] = useState<Date | undefined>(initial?.targetDate ? new Date(initial.targetDate) : undefined);
  const [status, setStatus] = useState<MilestoneStatus>((initial?.status as MilestoneStatus) || 'upcoming');
  const [strictGate, setStrictGate] = useState(Boolean(initial?.data?.strictGate));
  const [description, setDescription] = useState(initial?.description || '');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) { toast.error('Verkefni vantar'); return; }
    if (!name.trim()) { toast.error('Heiti hliÃ°s vantar'); return; }
    setSaving(true);
    try {
      await onSave({
        projectId, name: name.trim(), sequence: Number(sequence) || 0,
        targetDate: targetDate ? targetDate.getTime() : null,
        status,
        description,
        data: { ...(initial?.data || {}), strictGate },
      });
    } finally { setSaving(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        {!fixedProjectId && (
          <div className="col-span-2 space-y-1.5">
            <Label>Verkefni *</Label>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger><SelectValue placeholder="Veldu verkefni" /></SelectTrigger>
              <SelectContent>
                {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="gname">Heiti hliÃ°s *</Label>
          <Input id="gname" value={name} onChange={e => setName(e.target.value)} placeholder="VerkhÃ¶nnun" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="gseq">RÃ¶Ã°</Label>
          <Input id="gseq" type="number" value={sequence} onChange={e => setSequence(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>Dagsetning</Label>
          <DatePicker date={targetDate} setDate={setTargetDate} />
        </div>
        <div className="space-y-1.5">
          <Label>StaÃ°a</Label>
          <Select value={status} onValueChange={v => setStatus(v as MilestoneStatus)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {MILESTONE_STATUSES.map(s => <SelectItem key={s} value={s}>{MILESTONE_STATUS_LABEL[s]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2 pt-6">
          <input id="strict" type="checkbox" checked={strictGate} onChange={e => setStrictGate(e.target.checked)} className="h-4 w-4" />
          <Label htmlFor="strict" className="cursor-pointer">Strangt hliÃ° (loka ekki meÃ° rauÃ°a tengingu)</Label>
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="gdesc">LÃ½sing</Label>
          <Textarea id="gdesc" value={description} onChange={e => setDescription(e.target.value)} rows={2} />
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>HÃ¦tta viÃ°</Button>
        <Button type="submit" disabled={saving}>{saving ? 'Vistaâ€¦' : initial?.id ? 'UppfÃ¦ra' : 'BÃºa til'}</Button>
      </DialogFooter>
    </form>
  );
}

// â”€â”€ Main register â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export default function CoordinationRegister({ fixedProjectId }: { fixedProjectId?: string } = {}) {
  const toast = useToast();
  const [milestones, setMilestones] = useState<CoordMilestone[]>([]);
  const [interfaces, setInterfaces] = useState<CoordInterface[]>([]);
  const [readiness, setReadiness] = useState<CoordReadiness[]>([]);
  const [meetings, setMeetings] = useState<any[]>([]);
  const [dismissedSuggestions, setDismissedSuggestions] = useState<Set<string>>(new Set());
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);

  const [ifFormOpen, setIfFormOpen] = useState(false);
  const [editingIf, setEditingIf] = useState<CoordInterface | null>(null);
  const [deletingIf, setDeletingIf] = useState<CoordInterface | null>(null);

  const [gateFormOpen, setGateFormOpen] = useState(false);
  const [editingGate, setEditingGate] = useState<CoordMilestone | null>(null);
  const [deletingGate, setDeletingGate] = useState<CoordMilestone | null>(null);

  const [projectFilter, setProjectFilter] = useState(fixedProjectId || 'all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [ms, ifs, projs, rd, mtgs] = await Promise.all([
        ipc.coordination.milestone.list(fixedProjectId),
        ipc.coordination.interface.list(fixedProjectId ? { projectId: fixedProjectId } : undefined),
        ipc.project.list<Project[]>(),
        ipc.coordination.readiness.list(fixedProjectId),
        ipc.meetingMinutes.list(fixedProjectId).catch(() => []),
      ]);
      setMilestones((ms || []).map(toCoordMilestone));
      const gateName = new Map((ms || []).map(g => [g.id, g.name] as const));
      setInterfaces((ifs || []).map(i => toCoordInterface(i, i.milestoneId ? gateName.get(i.milestoneId) : undefined)));
      setReadiness(rd || []);
      setMeetings((mtgs as any[]) || []);
      setProjects(projs || []);
    } catch { toast.error('MistÃ³kst aÃ° hlaÃ°a samrÃ¦mingargÃ¶gn'); }
    finally { setLoading(false); }
  }, [fixedProjectId]);

  useEffect(() => {
    loadData();
    const handler = (e: Event) => {
      const { type } = (e as CustomEvent<DataChangedDetail>).detail;
      if (type === 'coordination' || type === 'all') loadData();
    };
    window.addEventListener(DATA_CHANGED_EVENT, handler);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, handler);
  }, [loadData]);

  const activeProjectId = fixedProjectId || (projectFilter !== 'all' ? projectFilter : '');

  const gatesFor = useCallback(
    (pid: string) => milestones.filter(g => g.projectId === pid).sort((a, b) => a.sequence - b.sequence),
    [milestones],
  );

  const disciplineSuggestions = Array.from(new Set([
    ...STANDARD_DISCIPLINES,
    ...interfaces.flatMap(i => [i.providerLabel, i.consumerLabel]).filter(Boolean),
  ]));

  const { parked, showParked } = useProjectVisibility(projects);
  const projectOptionLabel = useProjectOptionLabel();
  const visibility = partitionByProjectVisibility(interfaces, (row) => row.projectId, parked, { showParked, explicitProjectId: fixedProjectId || projectFilter });
  const inView = visibility.visible;

  // Gates follow the same rule, so the all-projects gate row does not list a
  // closed job's milestones either.
  const gatesInView = partitionByProjectVisibility(milestones, (g) => g.projectId, parked, { showParked, explicitProjectId: fixedProjectId || projectFilter }).visible;

  const filteredInterfaces = inView.filter(i => {
    if (projectFilter !== 'all' && i.projectId !== projectFilter) return false;
    if (statusFilter !== 'all' && i.status !== statusFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return i.title.toLowerCase().includes(q)
        || i.providerLabel.toLowerCase().includes(q)
        || i.consumerLabel.toLowerCase().includes(q)
        || i.owner.toLowerCase().includes(q);
    }
    return true;
  });

  const ragFor = (i: CoordInterface) =>
    calculateInterfaceTrafficLight(i, i.milestoneId ? milestones.find(g => g.id === i.milestoneId) : null);

  const redCount = filteredInterfaces.filter(i => ragFor(i).status === 'red').length;
  const yellowCount = filteredInterfaces.filter(i => ragFor(i).status === 'yellow').length;
  const visibleGates = (projectFilter !== 'all' || fixedProjectId)
    ? gatesFor(activeProjectId)
    : [...gatesInView].sort((a, b) => a.sequence - b.sequence);
  const nextGate = visibleGates
    .filter(g => g.status !== 'passed' && g.status !== 'closed' && g.targetDate)
    .sort((a, b) => (a.targetDate! - b.targetDate!))[0];

  // Deep-sync: interfaces suggested from this project's standup action items (Phase D).
  const meetingIfaceSuggestions: MeetingInterfaceSuggestion[] = activeProjectId
    ? suggestInterfacesFromMeetings(
        meetings.filter((m: any) => m.projectId === activeProjectId).map(meetingRecordToSync),
        disciplineSuggestions,
        interfaces.filter(i => i.projectId === activeProjectId),
      ).filter(s => !dismissedSuggestions.has(s.key))
    : [];

  // â”€â”€ Interface CRUD â”€â”€
  const createInterface = async (data: Partial<CoordInterface>) => {
    try {
      const r = await ipc.coordination.interface.create(data);
      emitDataChanged({ type: 'coordination', action: 'create', id: r.id, projectId: r.projectId });
      toast.success('Tenging bÃºin til');
      setIfFormOpen(false);
      loadData();
    } catch (e) { toast.error(`MistÃ³kst: ${e}`); throw e; }
  };
  const updateInterface = async (data: Partial<CoordInterface>) => {
    if (!editingIf) return;
    try {
      await ipc.coordination.interface.update(editingIf.id, data);
      emitDataChanged({ type: 'coordination', action: 'update', id: editingIf.id, projectId: editingIf.projectId });
      toast.success('Tenging uppfÃ¦rÃ°');
      setEditingIf(null);
      loadData();
    } catch (e) { toast.error(`MistÃ³kst: ${e}`); throw e; }
  };
  const deleteInterface = async () => {
    if (!deletingIf) return;
    try {
      const removed = await ipc.coordination.interface.delete(deletingIf.id);
      if (!removed) { toast.error('Engu var breytt — línan var þegar farin.'); setDeletingIf(null); loadData(); return; }
      emitDataChanged({ type: 'coordination', action: 'delete', id: deletingIf.id, projectId: deletingIf.projectId });
      toast.success('Tengingu eytt');
      setDeletingIf(null);
      loadData();
    } catch (e) { toast.error(`MistÃ³kst: ${e}`); }
  };

  // Chain a blocked/overdue interface into a Risk / Task (registerChainService).
  const applyChain = async (sugg: ChainSuggestion) => {
    try {
      const res = await executeChainAction(sugg);
      emitDataChanged({ type: sugg.action === 'create_risk' ? 'risk' : 'task', action: 'create', id: res.id, projectId: sugg.prefill?.projectId });
      toast.success(res.message);
    } catch (e) { toast.error(`MistÃ³kst: ${e}`); }
  };

  // Create an interface from a meeting-derived suggestion (assigned to the next open gate).
  const createFromSuggestion = async (s: MeetingInterfaceSuggestion) => {
    if (!activeProjectId) return;
    try {
      const r = await ipc.coordination.interface.create({
        projectId: activeProjectId,
        providerLabel: s.provider, consumerLabel: s.consumer, title: s.title,
        milestoneId: nextGate?.id ?? null,
        status: 'not_started', criticality: 3,
      });
      emitDataChanged({ type: 'coordination', action: 'create', id: r.id, projectId: activeProjectId });
      toast.success(`Tenging bÃºin til: ${s.provider} â†’ ${s.consumer}`);
      loadData();
    } catch (e) { toast.error(`MistÃ³kst: ${e}`); }
  };
  const dismissSuggestion = (key: string) => setDismissedSuggestions(prev => new Set(prev).add(key));

  // â”€â”€ Gate CRUD â”€â”€
  const createGate = async (data: Partial<CoordMilestone>) => {
    try {
      const r = await ipc.coordination.milestone.create(data);
      emitDataChanged({ type: 'coordination', action: 'create', id: r.id, projectId: r.projectId });
      toast.success('HliÃ° bÃºiÃ° til');
      setGateFormOpen(false);
      loadData();
    } catch (e) { toast.error(`MistÃ³kst: ${e}`); throw e; }
  };
  const updateGate = async (data: Partial<CoordMilestone>) => {
    if (!editingGate) return;
    try {
      await ipc.coordination.milestone.update(editingGate.id, data);
      emitDataChanged({ type: 'coordination', action: 'update', id: editingGate.id, projectId: editingGate.projectId });
      toast.success('HliÃ° uppfÃ¦rt');
      setEditingGate(null);
      loadData();
    } catch (e) { toast.error(`MistÃ³kst: ${e}`); throw e; }
  };
  const deleteGate = async () => {
    if (!deletingGate) return;
    try {
      const removed = await ipc.coordination.milestone.delete(deletingGate.id);
      if (!removed) { toast.error('Engu var breytt — línan var þegar farin.'); setDeletingGate(null); loadData(); return; }
      emitDataChanged({ type: 'coordination', action: 'delete', id: deletingGate.id, projectId: deletingGate.projectId });
      toast.success('HliÃ°i eytt');
      setDeletingGate(null);
      loadData();
    } catch (e) { toast.error(`MistÃ³kst: ${e}`); }
  };

  const closeGate = async (gate: CoordMilestone) => {
    const gateIfaces = interfaces.filter(i => i.milestoneId === gate.id);
    const guard = canCloseGate(gate, gateIfaces);
    if (!guard.ok) { toast.error(guard.reason); return; }
    try {
      await ipc.coordination.milestone.update(gate.id, { status: 'passed' });
      emitDataChanged({ type: 'coordination', action: 'update', id: gate.id, projectId: gate.projectId });
      toast.success(guard.reason === 'Ã lagi.' ? 'HliÃ° lokaÃ°' : guard.reason);
      loadData();
    } catch (e) { toast.error(`MistÃ³kst: ${e}`); }
  };

  // â”€â”€ Seed the standard building matrix for the active project â”€â”€
  const seedStandard = async () => {
    if (!activeProjectId) { toast.error('Veldu verkefni fyrst'); return; }
    const existingIfaces = interfaces.filter(i => i.projectId === activeProjectId);
    if (existingIfaces.length > 0) { toast.error('VerkefniÃ° er Ã¾egar meÃ° skrÃ¡Ã°ar tengingar'); return; }
    try {
      const gateByName = new Map(gatesFor(activeProjectId).map(g => [g.name, g] as const));
      for (const g of DEFAULT_GATE_TEMPLATE) {
        if (!gateByName.has(g.name)) {
          const created = await ipc.coordination.milestone.create({
            projectId: activeProjectId, name: g.name, sequence: g.sequence, status: 'upcoming',
          });
          gateByName.set(g.name, toCoordMilestone(created));
        }
      }
      for (const row of STANDARD_BUILDING_INTERFACES) {
        const gate = gateByName.get(row.gate);
        await ipc.coordination.interface.create({
          projectId: activeProjectId,
          milestoneId: gate?.id ?? null,
          providerLabel: row.provider, consumerLabel: row.consumer,
          title: row.title, criticality: row.criticality, status: 'not_started',
        });
      }
      emitDataChanged({ type: 'coordination', action: 'create', projectId: activeProjectId });
      toast.success('StaÃ°laÃ° samrÃ¦mingarnet bÃºiÃ° til (4 hliÃ° + tengingar)');
      loadData();
    } catch (e) { toast.error(`MistÃ³kst aÃ° bÃºa til staÃ°laÃ° net: ${e}`); }
  };

  // â”€â”€ Export â”€â”€
  const handleCSV = () => {
    const rows = filteredInterfaces.map(i => {
      const rag = ragFor(i);
      return [
        i.providerLabel, i.consumerLabel, i.title, i.milestoneName || 'â€”',
        INTERFACE_STATUS_LABEL[i.status as InterfaceStatus] || i.status,
        String(i.criticality), fmtDate(i.neededBy), rag.status, i.owner,
      ];
    });
    downloadCSV(
      ['Afhendir', 'Ãžarf', 'Tenging', 'HliÃ°', 'StaÃ°a', 'MikilvÃ¦gi', 'Ãžarf fyrir', 'RAG', 'ÃbyrgÃ°'],
      rows, 'samraeming.csv',
    );
    toast.success('CSV flutt Ãºt');
  };

  const handlePrint = () => {
    // A3 coordination sheet â€” group interfaces by gate, blank markup columns for the standup.
    const projName = projects.find(p => p.id === activeProjectId)?.name;
    const gateSections = visibleGates.map(g => {
      const gi = filteredInterfaces.filter(i => i.milestoneId === g.id);
      const rag = calculateGateTrafficLight(g, interfaces.filter(i => i.milestoneId === g.id));
      const rows = gi.map(i => {
        const r = ragFor(i);
        return `<tr>
          <td class="tl-${r.status}">â—</td>
          <td>${i.providerLabel} â†’ ${i.consumerLabel}</td>
          <td>${i.title}</td>
          <td>${INTERFACE_STATUS_LABEL[i.status as InterfaceStatus] || i.status}</td>
          <td>${fmtDate(i.neededBy || g.targetDate)}</td>
          <td class="mark"></td><td class="mark"></td>
        </tr>`;
      }).join('');
      return `<tr class="gate"><td colspan="7"><b>${g.name}</b> <span class="muted">${fmtDate(g.targetDate)} Â· ${MILESTONE_STATUS_LABEL[g.status as MilestoneStatus] || g.status} Â· ${rag.reason}</span></td></tr>${rows || '<tr><td colspan="7" class="muted">Engar tengingar</td></tr>'}`;
    }).join('');
    const unassigned = filteredInterfaces.filter(i => !i.milestoneId);
    const unassignedRows = unassigned.length
      ? `<tr class="gate"><td colspan="7"><b>Ãn hliÃ°s</b></td></tr>` + unassigned.map(i => {
          const r = ragFor(i);
          return `<tr><td class="tl-${r.status}">â—</td><td>${i.providerLabel} â†’ ${i.consumerLabel}</td><td>${i.title}</td><td>${INTERFACE_STATUS_LABEL[i.status as InterfaceStatus] || i.status}</td><td>${fmtDate(i.neededBy)}</td><td class="mark"></td><td class="mark"></td></tr>`;
        }).join('')
      : '';

    const html = `<!DOCTYPE html><html><head><title>SamrÃ¦mingarblaÃ°</title>
<style>
  @page{margin:0;size:A3 landscape}body{margin:14mm;font-family:Arial,sans-serif;font-size:11px}
  h1{font-size:18px;margin-bottom:2px}p{color:#666;margin:0 0 12px}
  table{width:100%;border-collapse:collapse}
  th{background:#1e293b;color:white;padding:6px 8px;text-align:left;font-size:10px}
  td{padding:6px 8px;border-bottom:1px solid #e2e8f0;font-size:10px}
  tr.gate td{background:#f1f5f9;border-top:2px solid #cbd5e1}
  .muted{color:#64748b;font-weight:400}
  .mark{width:90px;border-left:1px solid #cbd5e1;background:#fafafa}
  .tl-red{color:#dc2626;font-weight:700}.tl-yellow{color:#d97706;font-weight:700}.tl-green{color:#16a34a}
</style></head><body>
<h1>SamrÃ¦mingarblaÃ°${projName ? ` â€” ${projName}` : ''}</h1>
<p>BÃºiÃ° til ${formatDate(Date.now())} Â· ${filteredInterfaces.length} tengingar Â· ${redCount} rauÃ°ar Â· ${yellowCount} Ã­ hÃ¦ttu</p>
<table><thead><tr>
  <th>RAG</th><th>Afhendir â†’ Ãžarf</th><th>Tenging</th><th>StaÃ°a</th><th>Ãžarf fyrir</th><th>% (fylla Ãºt)</th><th>Hindranir (fylla Ãºt)</th>
</tr></thead><tbody>${gateSections}${unassignedRows}</tbody></table>
</body></html>`;
    printHtmlReport(html);
    toast.success('Sent Ã­ prentun');
  };

  return (
    <div className={fixedProjectId ? '' : 'p-6 max-w-[1400px] mx-auto'}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-2">
          <GitMerge className="h-6 w-6 text-indigo-500" />
          <div>
            <h1 className="text-xl font-semibold">SamrÃ¦ming</h1>
            <p className="text-sm text-muted-foreground">Ãžverfagleg samhÃ¦fing hÃ¶nnunargreina yfir hÃ¶nnunarhliÃ°</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={seedStandard} className="gap-1.5" disabled={!activeProjectId}>
            <Sparkles className="h-4 w-4" />StaÃ°laÃ° net
          </Button>
          <Button variant="outline" size="sm" onClick={handlePrint} className="gap-1.5"><Printer className="h-4 w-4" />Prenta</Button>
          <Button variant="outline" size="sm" onClick={handleCSV} className="gap-1.5"><Download className="h-4 w-4" />CSV</Button>
          <Button size="sm" variant="outline" onClick={() => { setEditingGate(null); setGateFormOpen(true); }} className="gap-1.5">
            <Flag className="h-4 w-4" />NÃ½tt hliÃ°
          </Button>
          <Button size="sm" onClick={() => { setEditingIf(null); setIfFormOpen(true); }} className="gap-1.5">
            <Plus className="h-4 w-4" />NÃ½ tenging
          </Button>
        </div>
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
        <div className="rounded-lg border p-3"><div className="text-2xl font-semibold">{filteredInterfaces.length}</div><div className="text-xs text-muted-foreground">Tengingar</div></div>
        <div className="rounded-lg border p-3"><div className="text-2xl font-semibold text-red-600">{redCount}</div><div className="text-xs text-muted-foreground">RauÃ°ar (stopp / Ã¡ eftir)</div></div>
        <div className="rounded-lg border p-3"><div className="text-2xl font-semibold text-amber-600">{yellowCount}</div><div className="text-xs text-muted-foreground">Ã hÃ¦ttu</div></div>
        <div className="rounded-lg border p-3"><div className="text-sm font-semibold truncate">{nextGate ? nextGate.name : 'â€”'}</div><div className="text-xs text-muted-foreground">NÃ¦sta hliÃ° {nextGate?.targetDate ? `Â· ${fmtDate(nextGate.targetDate)}` : ''}</div></div>
      </div>

      {/* Deep-sync: interfaces suggested from standup action items */}
      {meetingIfaceSuggestions.length > 0 && (
        <div className="mb-5 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/20 p-3">
          <div className="flex items-center gap-2 mb-2 text-sm font-medium text-indigo-700 dark:text-indigo-300">
            <Sparkles className="h-4 w-4" /> TillÃ¶gur Ãºr fundargerÃ°um ({meetingIfaceSuggestions.length})
          </div>
          <div className="space-y-1.5">
            {meetingIfaceSuggestions.map(s => (
              <div key={s.key} className="flex items-center gap-2 text-sm">
                <span className="font-medium whitespace-nowrap">{s.provider} â†’ {s.consumer}</span>
                <span className="text-muted-foreground truncate flex-1">{s.title}</span>
                <span className="text-xs text-muted-foreground whitespace-nowrap hidden md:inline">{s.meetingTitle}</span>
                <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => createFromSuggestion(s)}>
                  <Plus className="h-3 w-3" />BÃºa til
                </Button>
                <button onClick={() => dismissSuggestion(s.key)} title="Hafna" className="text-muted-foreground hover:text-red-600">
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        {!fixedProjectId && (
          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger className="w-56"><SelectValue placeholder="Ã–ll verkefni" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Ã–ll verkefni</SelectItem>
              {projects.map(p => <SelectItem key={p.id} value={p.id}>{projectOptionLabel(p)}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-44"><SelectValue placeholder="Ã–ll staÃ°a" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Ã–ll staÃ°a</SelectItem>
            {INTERFACE_STATUSES.map(s => <SelectItem key={s} value={s}>{INTERFACE_STATUS_LABEL[s]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input placeholder="Leitaâ€¦" value={search} onChange={e => setSearch(e.target.value)} className="w-56" />
      </div>

      <ParkedProjectsNotice hiddenCount={visibility.hiddenCount} hasParked={parked.size > 0} />

      {/* Readiness heatmap (single project only â€” disciplines & gates are project-scoped) */}
      {activeProjectId && (
        <CoordinationHeatmap
          projectId={activeProjectId}
          gates={visibleGates}
          interfaces={interfaces.filter(i => i.projectId === activeProjectId)}
          readiness={readiness.filter(r => r.projectId === activeProjectId)}
          onChanged={loadData}
        />
      )}

      {/* Gates row */}
      {visibleGates.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-5">
          {visibleGates.map(g => {
            const rag = calculateGateTrafficLight(g, interfaces.filter(i => i.milestoneId === g.id));
            return (
              <div key={g.id} className="group flex items-center gap-2 rounded-lg border px-3 py-2">
                <span className={`h-2.5 w-2.5 rounded-full ${TL_DOT[rag.status]}`} title={rag.reason} />
                <div>
                  <div className="text-sm font-medium">{g.name}</div>
                  <div className="text-xs text-muted-foreground">{fmtDate(g.targetDate)} Â· {MILESTONE_STATUS_LABEL[g.status as MilestoneStatus] || g.status}</div>
                </div>
                {g.status !== 'passed' && g.status !== 'closed' && (
                  <button onClick={() => closeGate(g)} title="Loka hliÃ°i" className="opacity-0 group-hover:opacity-100 text-green-600 hover:text-green-700"><CheckCircle2 className="h-4 w-4" /></button>
                )}
                <button onClick={() => { setEditingGate(g); setGateFormOpen(true); }} title="Breyta" className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-foreground"><Edit2 className="h-4 w-4" /></button>
                <button onClick={() => setDeletingGate(g)} title="EyÃ°a" className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
              </div>
            );
          })}
        </div>
      )}

      {/* Interfaces table */}
      {loading ? (
        <div className="text-center py-16 text-muted-foreground">HleÃ°â€¦</div>
      ) : filteredInterfaces.length === 0 ? (
        <div className="text-center py-16 border rounded-lg">
          <GitMerge className="h-10 w-10 mx-auto text-muted-foreground/40 mb-3" />
          <p className="text-muted-foreground mb-3">Engar tengingar skrÃ¡Ã°ar.</p>
          {activeProjectId && <Button variant="outline" size="sm" onClick={seedStandard} className="gap-1.5"><Sparkles className="h-4 w-4" />BÃºa til staÃ°laÃ° net</Button>}
        </div>
      ) : (
        <div className="overflow-x-auto border rounded-lg">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs">
              <tr>
                <th className="text-left px-3 py-2">RAG</th>
                <th className="text-left px-3 py-2">Afhendir â†’ Ãžarf</th>
                <th className="text-left px-3 py-2">Tenging</th>
                <th className="text-left px-3 py-2">HliÃ°</th>
                <th className="text-left px-3 py-2">StaÃ°a</th>
                <th className="text-left px-3 py-2">Mikilv.</th>
                <th className="text-left px-3 py-2">Ãžarf fyrir</th>
                <th className="text-left px-3 py-2">ÃbyrgÃ°</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {filteredInterfaces.map(i => {
                const rag = ragFor(i);
                const chain = getCoordinationChainSuggestions(
                  i, i.milestoneId ? milestones.find(g => g.id === i.milestoneId) : undefined,
                )[0];
                return (
                  <Fragment key={i.id}>
                    <tr className="border-t hover:bg-muted/30">
                      <td className="px-3 py-2"><TrafficBadge status={rag.status} reason={rag.reason} /></td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          {i.providerLabel}<ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />{i.consumerLabel}
                        </span>
                      </td>
                      <td className="px-3 py-2">{i.title}</td>
                      <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{i.milestoneName || 'â€”'}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{INTERFACE_STATUS_LABEL[i.status as InterfaceStatus] || i.status}</td>
                      <td className="px-3 py-2">{i.criticality}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{fmtDate(i.neededBy)}</td>
                      <td className="px-3 py-2 text-muted-foreground">{i.owner || 'â€”'}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1 justify-end">
                          {chain && (
                            <button
                              onClick={() => applyChain(chain)}
                              title={chain.title}
                              className={chain.action === 'create_risk' ? 'text-red-600 hover:text-red-700' : 'text-amber-600 hover:text-amber-700'}
                            >
                              <Link2 className="h-4 w-4" />
                            </button>
                          )}
                          <button onClick={() => { setEditingIf(i); setIfFormOpen(true); }} className="text-muted-foreground hover:text-foreground"><Edit2 className="h-4 w-4" /></button>
                          <button onClick={() => setDeletingIf(i)} className="text-muted-foreground hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                        </div>
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Interface form dialog */}
      <Dialog open={ifFormOpen || !!editingIf} onOpenChange={v => { if (!v) { setIfFormOpen(false); setEditingIf(null); } }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>{editingIf ? 'Breyta tengingu' : 'NÃ½ tenging'}</DialogTitle></DialogHeader>
          <InterfaceForm
            initial={editingIf || undefined}
            projects={projects}
            gates={milestones}
            disciplineSuggestions={disciplineSuggestions}
            fixedProjectId={fixedProjectId}
            onSave={editingIf ? updateInterface : createInterface}
            onCancel={() => { setIfFormOpen(false); setEditingIf(null); }}
          />
        </DialogContent>
      </Dialog>

      {/* Gate form dialog */}
      <Dialog open={gateFormOpen || !!editingGate} onOpenChange={v => { if (!v) { setGateFormOpen(false); setEditingGate(null); } }}>
        <DialogContent className="max-w-xl">
          <DialogHeader><DialogTitle>{editingGate ? 'Breyta hliÃ°i' : 'NÃ½tt hliÃ°'}</DialogTitle></DialogHeader>
          <GateForm
            initial={editingGate || undefined}
            projects={projects}
            fixedProjectId={fixedProjectId}
            onSave={editingGate ? updateGate : createGate}
            onCancel={() => { setGateFormOpen(false); setEditingGate(null); }}
          />
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deletingIf}
        onOpenChange={v => !v && setDeletingIf(null)}
        title="EyÃ°a tengingu?"
        description={deletingIf ? `"${deletingIf.providerLabel} â†’ ${deletingIf.consumerLabel}: ${deletingIf.title}" verÃ°ur eytt.` : ''}
        onConfirm={deleteInterface}
      />
      <ConfirmDialog
        open={!!deletingGate}
        onOpenChange={v => !v && setDeletingGate(null)}
        title="EyÃ°a hliÃ°i?"
        description={deletingGate ? `HliÃ° "${deletingGate.name}" verÃ°ur eytt. Tengingar haldast en missa hliÃ°iÃ° sitt.` : ''}
        onConfirm={deleteGate}
      />
    </div>
  );
}
