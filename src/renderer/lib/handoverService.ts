/**
 * Handover Service
 *
 * Generates a styled HTML handover document and triggers the system print dialog
 * (user can save as PDF). Uses iframe-based printing via `printHtmlReport` — works
 * in Tauri WebView where window.open() is blocked.
 *
 * Scope rule: this document is the ONE artefact a departing PM hands over, so it
 * must cover every register the app maintains. When a register is added to the
 * app, it is added here too — `handoverCoverage.test.ts` fails otherwise.
 *
 * Grounding rule: nothing here is inferred. A register with no rows says so; it
 * never omits a section, because a missing section reads as "no such work"
 * rather than "nothing recorded".
 */

import { tauriAdapter } from './tauriAdapter';
import { formatDate, formatTime } from './dateFormat';
import { isCompletedTask, isOpenTask } from './taskStatus';
import { isOpenRisk, isCriticalOpenRisk, isHighOpenRisk, riskLevel, RISK_LEVEL_LABEL, RISK_LEVEL_COLOR } from './riskStatus';
import { hydrateStoredEstimate, readIndexStamp, isStaleIndex, formatIndexStamp } from './costEstimate';
import { formatCurrency } from './currencyFormat';
import { printHtmlReport } from './exportUtils';
import { calculateInterfaceTrafficLight, calculateGateTrafficLight } from './coordination/trafficLight';
import { toCoordMilestone, toCoordInterface } from './coordination/types';
import { calculateBidderTrafficLight, calculatePackageTrafficLight } from './procurement/trafficLight';
import { toProcPackage, toProcBidder } from './procurement/types';
import { isAwaitingResponse, isOverdueRfi } from './rfiStatus';
import { isOpenDeliverable, isOverdueDeliverable, isOverdueSubmittal } from './registerStatus';

const invoke = (cmd: string, args?: any) => tauriAdapter.invoke(cmd, args);

// -- Types --------------------------------------------------------------------

interface Project {
  id: string;
  name: string;
  description?: string;
  status?: string;
  color?: string;
  budget?: number;
  startDate?: string | number;
  endDate?: string | number;
}

interface Task {
  id: string;
  title: string;
  status: string;
  priority?: string;
  dueDate?: string | number;
  /** Real rows carry `assignee`; `assignedTo` is the declared-but-unused alias. */
  assignee?: string;
  assignedTo?: string;
  projectId: string;
}

interface Note {
  id: string;
  title: string;
  content: string;
  projectId?: string;
  type?: string;
  metadata?: { type?: string };
  createdAt?: string | number;
}

interface CalendarEvent {
  id: string;
  title: string;
  startDate: string | number;
  endDate?: string | number;
  projectId?: string;
}

interface Rfi {
  id: string;
  rfiNo?: string;
  subject?: string;
  status: string;
  priority?: string;
  raisedBy?: string;
  sentTo?: string;
  responseDue?: number;
  costImpact?: boolean;
  projectId?: string;
}

/**
 * Field names here are the ones the Rust `co_list` command actually returns,
 * verified against the live register. The previous set — `coNo`, `value`,
 * `dateSubmitted` — matched nothing: every real row fell through to a UUID
 * fragment, a `—` date, and a change-order total of zero.
 */
interface ChangeOrder {
  id: string;
  coNumber?: string;
  coNo?: string;            // legacy alias
  title?: string;
  status: string;
  /** The money column is `costImpact`. A change order has no `value` field. */
  costImpact?: number;
  value?: number;           // legacy alias
  raisedBy?: string;
  requestedBy?: string;     // legacy alias
  dateRaised?: number;
  dateApproved?: number;
  dateSubmitted?: number;   // legacy alias
  projectId?: string;
}

interface Risk {
  id: string;
  title: string;
  category: string;
  likelihood: number;
  impact: number;
  riskScore: number;
  status: string;
  owner?: string;
  mitigation?: string;
}

interface Submittal {
  id: string;
  submittalNumber?: string;
  title: string;
  submittalType: string;
  status: string;
  revision?: string;
  submittedBy?: string;
  submittedTo?: string;
  dueDate?: number;
}

// -- Helpers ------------------------------------------------------------------

/**
 * Escape text destined for the HTML document.
 *
 * Everything below interpolates user-entered strings - project names, RFI
 * subjects, note bodies, contact companies. An unescaped `&` or `<` in any of
 * them silently corrupts the rest of the document, and a handover PDF that
 * quietly drops a paragraph is worse than one that fails loudly.
 */
const esc = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

/**
 * `45.000.000 kr.` — via `currencyFormat.ts`, which assembles the digits rather
 * than asking Intl for a locale WebView2 may not have. This document carries
 * contract values, so an ambiguous figure is a hazard.
 */
const money = (n: number | null | undefined, currency = 'ISK'): string =>
  formatCurrency(n, currency);

const fmtDate = (v: string | number | null | undefined) => {
  if (!v) return '—';
  try { return formatDate(v); }
  catch { return '—'; }
};

/** Icelandic short month names - no ICU required (mirrors dateFormat.ts). */
const MONTHS_IS = ['jan', 'feb', 'mar', 'apr', 'maí', 'jún', 'júl', 'ágú', 'sep', 'okt', 'nóv', 'des'];

const statusBadge = (status: string, map: Record<string, string>, label?: string): string => {
  const cls = map[status] || 'badge-neutral';
  return `<span class="badge ${cls}">${esc(label ?? status.replace(/_/g, ' '))}</span>`;
};

/** Shared renderer for the RAG dot used by procurement and coordination. */
const ragDot = (status: 'red' | 'yellow' | 'green', reason: string): string =>
  `<span class="rag rag-${status}"></span><span class="rag-reason">${esc(reason)}</span>`;

/** A register with no rows still gets its section, saying so. */
const emptyRow = (cols: number, msg: string) =>
  `<tr class="empty-row"><td colspan="${cols}">${esc(msg)}</td></tr>`;

/**
 * A row's human reference, falling back to a short id when it has none.
 *
 * Uses `||`, not `??`: on the live register eight change orders carry
 * `coNumber: ''` rather than null, and `??` passes an empty string straight
 * through — so those rows printed a blank identifier cell and the reader had no
 * way to refer to them at all. An empty reference is worse than an id fragment.
 */
const rowRef = (...candidates: Array<string | null | undefined>): string => {
  for (const c of candidates) if (c && String(c).trim()) return String(c).trim();
  return '';
};

/**
 * Render a recipient field that may hold either a plain name or a JSON array.
 *
 * Live transmittal rows carry both shapes — two of the four on Menningarhúsið
 * store `["Teiknistofan ehf.-Jón Jónsson","Teiknistofan ehf.-Anna Jónsdóttir"]` — and the
 * raw bracket-and-quote string was being printed into the document verbatim.
 */
const peopleList = (v: unknown): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return '';
  if (s.startsWith('[')) {
    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr)) return arr.filter(Boolean).map(String).join(', ');
    } catch { /* not JSON after all — fall through and print it as written */ }
  }
  return s;
};

const RFI_STATUS: Record<string, string> = {
  draft: 'badge-neutral', submitted: 'badge-blue', under_review: 'badge-yellow',
  answered: 'badge-green', closed: 'badge-green', rejected: 'badge-red',
};
const CO_STATUS: Record<string, string> = {
  draft: 'badge-neutral', submitted: 'badge-blue', under_review: 'badge-yellow',
  approved: 'badge-green', rejected: 'badge-red', withdrawn: 'badge-neutral', voided: 'badge-neutral',
};
const TX_STATUS: Record<string, string> = {
  draft: 'badge-neutral', sent: 'badge-blue', under_review: 'badge-yellow',
  approved: 'badge-green', rejected: 'badge-red', superseded: 'badge-neutral', cancelled: 'badge-neutral',
};
const PKG_STATUS: Record<string, string> = {
  Planning: 'badge-neutral', 'Pre-Bid': 'badge-neutral', Bidding: 'badge-blue',
  Evaluation: 'badge-yellow', Award: 'badge-green', Contract: 'badge-green',
  Complete: 'badge-green', 'On Hold': 'badge-yellow', Cancelled: 'badge-neutral',
};
const IFACE_STATUS: Record<string, string> = {
  not_started: 'badge-neutral', in_progress: 'badge-blue', provided: 'badge-blue',
  accepted: 'badge-green', blocked: 'badge-red',
};
const IFACE_LABEL: Record<string, string> = {
  not_started: 'Ekki hafið', in_progress: 'Í vinnslu', provided: 'Afhent',
  accepted: 'Samþykkt', blocked: 'Stopp',
};
const GATE_STATUS: Record<string, string> = {
  upcoming: 'badge-neutral', active: 'badge-blue', passed: 'badge-green', closed: 'badge-green',
};
const GATE_LABEL: Record<string, string> = {
  upcoming: 'Framundan', active: 'Virkt', passed: 'Lokið', closed: 'Lokað',
};
const DELIVERABLE_STATUS: Record<string, string> = {
  not_started: 'badge-neutral', in_progress: 'badge-blue', review: 'badge-yellow',
  issued: 'badge-green', approved: 'badge-green', on_hold: 'badge-yellow', cancelled: 'badge-neutral',
};
const PRIORITY_STYLE: Record<string, string> = {
  critical: 'color:#dc2626;font-weight:700',
  high: 'color:#ea580c;font-weight:600',
  medium: 'color:#ca8a04',
  low: 'color:#16a34a',
};

/**
 * A task counted in one of the explicit cover buckets. Anything else - including
 * an unrecognised status - falls to "To Do", so the four buckets always sum to
 * the total and no task disappears off the handover.
 */
const isTrackedBucket = (t: { status: string }): boolean =>
  isCompletedTask(t) || ['in_progress', 'in-progress', 'review', 'blocked'].includes(t.status);

// -- Main Export --------------------------------------------------------------

export async function exportHandoverAsPDF(
  projectId: string,
  onProgress?: (status: string) => void
): Promise<void> {
  onProgress?.('Loading project data…');

  const [
    project, tasks, allNotes, events, rfis, changeOrders, risks, submittals,
    disciplines, disciplineActuals, transmittalList,
    packageList, bidderList, milestoneList, interfaceList,
    contactList, meetingList, deliverableList, estimateList,
  ] = await Promise.all([
    invoke('project:get', { id: projectId }) as Promise<Project>,
    invoke('task:list', { projectId }) as Promise<Task[]>,
    invoke('note:list', {}).catch(() => []) as Promise<Note[]>,
    invoke('event:list', { projectId }).catch(() => []) as Promise<CalendarEvent[]>,
    invoke('rfi:list', { projectId }).catch(() => []) as Promise<Rfi[]>,
    invoke('co:list', { projectId }).catch(() => []) as Promise<ChangeOrder[]>,
    invoke('risk:list', { projectId }).catch(() => []) as Promise<Risk[]>,
    invoke('submittal:list', { projectId }).catch(() => []) as Promise<Submittal[]>,
    invoke('discipline:list', { projectId }).catch(() => []) as Promise<any[]>,
    invoke('discipline:monthly_actuals_list', { projectId }).catch(() => []) as Promise<any[]>,
    invoke('transmittal:list', { projectId }).catch(() => []) as Promise<any[]>,
    invoke('procurementPackage:list', { projectId }).catch(() => []) as Promise<any[]>,
    invoke('procurementBidder:list', { projectId }).catch(() => []) as Promise<any[]>,
    invoke('coordinationMilestone:list', { projectId }).catch(() => []) as Promise<any[]>,
    invoke('coordinationInterface:list', { projectId }).catch(() => []) as Promise<any[]>,
    invoke('contact:list', {}).catch(() => []) as Promise<any[]>,
    invoke('meetingMinutes:list', { projectId }).catch(() => []) as Promise<any[]>,
    invoke('deliverable_list', { projectId }).catch(() => []) as Promise<any[]>,
    // The single largest number on the project, and it was absent from the one
    // document a departing PM hands over. `handoverCoverage.test.ts` could not
    // see the omission because its register list is hand-maintained too.
    invoke('costEstimate:list', { projectId }).catch(() => []) as Promise<any[]>,
  ]);

  onProgress?.('Building document…');

  const notes = (allNotes || []).filter(
    (n) => n.projectId === projectId && (!n.metadata?.type || n.metadata.type !== 'transmittal')
  );
  const transmittals = (transmittalList || []) as any[];

  // The newer registers are narrowed through the SAME mappers the register pages
  // use, so the handover's traffic lights and the on-screen ones cannot disagree.
  const packages = (packageList || []).map((p: any) => toProcPackage(p));
  const bidders = (bidderList || []).map((b: any) => toProcBidder(b));
  const gateNameById = new Map((milestoneList || []).map((g: any) => [g.id, g.name] as const));
  const milestones = (milestoneList || []).map((m: any) => toCoordMilestone(m));
  const interfaces = (interfaceList || []).map((i: any) =>
    toCoordInterface(i, i.milestoneId ? gateNameById.get(i.milestoneId) : undefined)
  );
  const meetings = (meetingList || []) as any[];
  const deliverables = (deliverableList || []) as any[];
  const estimates = (estimateList || []) as any[];
  const latestEstimate = [...estimates].sort((a: any, b: any) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];

  // Contacts are global; `projects` is a JSON array of linked project ids.
  const contacts = (contactList || []).filter((c: any) => {
    try { return (JSON.parse(c.projects || '[]') as string[]).includes(projectId); }
    catch { return false; }
  });

  const now = Date.now();

  // -- Stats ------------------------------------------------------------------

  // `archived` is terminal but NOT completed (taskStatus.ts). It is excluded from
  // the completion denominator so shelving work cannot move the percentage.
  const allTasks = tasks || [];
  const taskArchived = allTasks.filter((t) => t.status === 'archived').length;
  const counted = allTasks.filter((t) => t.status !== 'archived');
  const taskDone = counted.filter((t) => isCompletedTask(t)).length;
  const taskInProgress = counted.filter((t) => ['in_progress', 'in-progress'].includes(t.status)).length;
  const taskReview = counted.filter((t) => t.status === 'review').length;
  const taskBlocked = counted.filter((t) => t.status === 'blocked').length;
  const taskTodo = counted.filter((t) => !isTrackedBucket(t)).length;
  const taskTotal = counted.length;
  const pct = taskTotal > 0 ? Math.round((taskDone / taskTotal) * 100) : 0;

  // Same rule as `isOpenTask`/`isOpenRisk` above: never a string compare. The
  // hand-rolled list handed the incoming PM a rejected RFI as outstanding work.
  const openRfis = (rfis || []).filter(isAwaitingResponse);
  const overdueRfis = openRfis.filter((r) => isOverdueRfi(r, now));
  const rfiWithCost = (rfis || []).filter((r) => r.costImpact).length;

  const pendingCos = (changeOrders || []).filter((c) => ['submitted', 'under_review', 'pending'].includes(c.status));
  const approvedCos = (changeOrders || []).filter((c) => c.status === 'approved');
  // Read the field the live rows actually carry, falling back to the legacy
  // alias — the declared type and the runtime shape disagree here (CLAUDE.md).
  const coValue = (c: ChangeOrder) => c.costImpact ?? c.value ?? 0;
  const coRaisedBy = (c: ChangeOrder) => c.raisedBy || c.requestedBy || '';
  const taskOwner = (t: Task) => t.assignee || t.assignedTo || '';
  const totalApprovedValue = approvedCos.reduce((s, c) => s + coValue(c), 0);
  const totalPendingValue = pendingCos.reduce((s, c) => s + coValue(c), 0);

  const txApproved = transmittals.filter((t: any) => t.status === 'approved').length;
  const txUnderReview = transmittals.filter((t: any) => t.status === 'under_review').length;

  // `isOpenRisk`, NOT `status === 'open'`. On the live register the highest
  // scoring risk carries `mitigating`, which the string check missed entirely.
  const openRiskList = (risks || []).filter((r) => isOpenRisk(r));
  const criticalRisks = (risks || []).filter((r) => isCriticalOpenRisk(r));
  const highRisks = (risks || []).filter((r) => isHighOpenRisk(r));

  const pendingSubmittals = (submittals || []).filter((s) => ['submitted', 'under_review'].includes(s.status));
  const overdueSubmittals = (submittals || []).filter((s) =>
    isOverdueSubmittal(s, now)
  );

  // Procurement / coordination RAG is computed at read time, never stored.
  const pkgRag = new Map(packages.map((p) =>
    [p.id, calculatePackageTrafficLight(p, bidders.filter((b) => b.packageId === p.id))] as const));
  const pkgRed = [...pkgRag.values()].filter((r) => r.status === 'red').length;
  const pkgAmber = [...pkgRag.values()].filter((r) => r.status === 'yellow').length;
  const activePackages = packages.filter((p) => !['Complete', 'Cancelled'].includes(p.status));

  const ifaceRag = new Map(interfaces.map((i) => {
    const gate = i.milestoneId ? milestones.find((m) => m.id === i.milestoneId) : null;
    return [i.id, calculateInterfaceTrafficLight(i, gate)] as const;
  }));
  const ifaceRed = [...ifaceRag.values()].filter((r) => r.status === 'red').length;
  const ifaceAmber = [...ifaceRag.values()].filter((r) => r.status === 'yellow').length;
  const openInterfaces = interfaces.filter((i) => i.status !== 'accepted');

  const openDeliverables = deliverables.filter(isOpenDeliverable);
  const overdueDeliverables = deliverables.filter((d: any) =>
    isOverdueDeliverable(d, now)
  );

  const upcomingEvents = (events || [])
    .filter((e) => new Date(e.startDate).getTime() >= now)
    .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
    .slice(0, 8);

  // `isOpenTask`, NOT `status !== 'done'` - the raw comparison listed shelved
  // (archived) work to the incoming owner as still outstanding.
  const allOpenTasks = allTasks.filter((t) => isOpenTask(t));
  const openTaskList = [...allOpenTasks]
    .sort((a, b) => {
      const order = ['blocked', 'in_progress', 'in-progress', 'review', 'todo'];
      return order.indexOf(a.status) - order.indexOf(b.status);
    })
    .slice(0, 25);

  const accent = project.color || '#6366f1';

  // -- CSS --------------------------------------------------------------------

  const css = `
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    /* Zero @page margin + body margin. WebView2 prints its own header/URL strip
       into any NON-zero @page margin - see the export rules in CLAUDE.md. */
    @page { size: A4; margin: 0mm; }
    body { font-family: 'Segoe UI', system-ui, sans-serif; font-size: 10pt; color: #1e293b; background: #fff; margin: 16mm 14mm; }

    /* Cover */
    .cover { min-height: 245mm; display: flex; flex-direction: column; justify-content: center; break-after: page; }
    .cover-accent { height: 8px; background: ${accent}; border-radius: 4px; margin-bottom: 30px; }
    .cover-label { font-size: 9pt; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #64748b; margin-bottom: 12px; }
    .cover-title { font-size: 28pt; font-weight: 800; color: #0f172a; line-height: 1.15; margin-bottom: 8px; }
    .cover-sub { font-size: 12pt; color: #64748b; margin-bottom: 26px; }
    .cover-completion { margin-top: 26px; }
    .progress-bar-bg { height: 10px; background: #e2e8f0; border-radius: 99px; overflow: hidden; margin-top: 8px; }
    .progress-bar-fill { height: 100%; background: ${accent}; border-radius: 99px; width: ${pct}%; }
    .progress-label { font-size: 9pt; color: #64748b; margin-top: 4px; }

    /* Contents */
    .toc { margin-top: 26px; border-top: 1px solid #e2e8f0; padding-top: 14px; }
    .toc-head { font-size: 8pt; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: #94a3b8; margin-bottom: 8px; }
    .toc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 24px; }
    .toc-item { display: flex; justify-content: space-between; gap: 10px; font-size: 9pt; padding: 3px 0; border-bottom: 1px dotted #e2e8f0; }
    .toc-name { color: #475569; }
    .toc-count { color: #94a3b8; font-variant-numeric: tabular-nums; white-space: nowrap; }

    /* Section */
    .section { break-inside: avoid-page; margin-bottom: 20px; }
    .section-header { display: flex; align-items: baseline; gap: 8px; border-bottom: 2px solid ${accent}; padding-bottom: 6px; margin-bottom: 12px; }
    .section-title { font-size: 12pt; font-weight: 700; color: #0f172a; letter-spacing: -.01em; }
    .section-count { margin-left: auto; font-size: 8pt; color: #94a3b8; font-weight: 500; text-align: right; }
    .subhead { background: #fff; text-transform: none; letter-spacing: 0; font-size: 9pt; color: #0f172a; padding-left: 0; padding-top: 14px; }

    /* Stat grid */
    .stat-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 10px; }
    .stat-card { padding: 12px 14px; border-radius: 8px; border: 1px solid #e2e8f0; }
    .stat-value { font-size: 22pt; font-weight: 800; line-height: 1; }
    .stat-label { font-size: 8pt; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: #94a3b8; margin-top: 4px; }
    .stat-sub { font-size: 8pt; color: #94a3b8; margin-top: 2px; }
    .stat-green { background: #f0fdf4; border-color: #bbf7d0; } .stat-green .stat-value { color: #16a34a; }
    .stat-blue  { background: #eff6ff; border-color: #bfdbfe; } .stat-blue  .stat-value { color: #2563eb; }
    .stat-amber { background: #fffbeb; border-color: #fde68a; } .stat-amber .stat-value { color: #d97706; }
    .stat-red   { background: #fef2f2; border-color: #fecaca; } .stat-red   .stat-value { color: #dc2626; }
    .stat-slate { background: #f8fafc; border-color: #e2e8f0; } .stat-slate .stat-value { color: #475569; }
    .stat-indigo{ background: #eef2ff; border-color: #c7d2fe; } .stat-indigo .stat-value { color: #4f46e5; }

    /* Table */
    table { width: 100%; border-collapse: collapse; font-size: 9pt; }
    th { background: #f8fafc; text-align: left; padding: 7px 10px; font-size: 8pt; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #64748b; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
    td { padding: 7px 10px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
    tr:last-child td { border-bottom: none; }
    tr:nth-child(even) td { background: #fafafa; }
    .col-no { width: 72px; font-family: monospace; font-size: 8.5pt; font-weight: 700; color: #0f172a; }
    .col-status { width: 108px; }
    .col-value { width: 110px; text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .col-date { width: 90px; white-space: nowrap; }
    .title-cell { font-weight: 600; color: #0f172a; }
    .sub-cell { font-size: 8pt; color: #64748b; margin-top: 1px; }
    .overdue { color: #dc2626; font-weight: 700; }
    .empty-row td { text-align: center; color: #94a3b8; font-style: italic; padding: 16px; }

    /* Badges */
    .badge { display: inline-block; padding: 2px 8px; border-radius: 99px; font-size: 7.5pt; font-weight: 700; letter-spacing: .03em; text-transform: capitalize; white-space: nowrap; }
    .badge-green  { background: #dcfce7; color: #166534; }
    .badge-blue   { background: #dbeafe; color: #1d4ed8; }
    .badge-yellow { background: #fef9c3; color: #854d0e; }
    .badge-red    { background: #fee2e2; color: #991b1b; }
    .badge-neutral{ background: #f1f5f9; color: #475569; }

    /* RAG dot (procurement + coordination) */
    .rag { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
    .rag-red { background: #ef4444; } .rag-yellow { background: #f59e0b; } .rag-green { background: #22c55e; }
    .rag-reason { font-size: 8pt; color: #64748b; }

    /* Recommendation cards */
    .rec-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .rec-card { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 8px; background: #fafafa; break-inside: avoid; }
    .rec-dot { width: 10px; height: 10px; border-radius: 50%; margin-top: 3px; flex-shrink: 0; }
    .rec-title { font-weight: 700; font-size: 9.5pt; color: #0f172a; }
    .rec-body { font-size: 8.5pt; color: #64748b; margin-top: 2px; }

    /* Notes */
    .note-card { padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 6px; margin-bottom: 8px; break-inside: avoid; }
    .note-title { font-weight: 700; font-size: 9.5pt; color: #0f172a; margin-bottom: 3px; }
    .note-body { font-size: 8.5pt; color: #475569; line-height: 1.5; white-space: pre-wrap; }

    /* Event list */
    .event-item { display: flex; align-items: flex-start; gap: 12px; padding: 8px 0; border-bottom: 1px solid #f1f5f9; break-inside: avoid; }
    .event-date-block { min-width: 52px; text-align: center; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 4px 6px; }
    .event-day { font-size: 14pt; font-weight: 800; color: ${accent}; line-height: 1; }
    .event-month { font-size: 7pt; text-transform: uppercase; letter-spacing: .08em; color: #94a3b8; }
    .event-title { font-weight: 600; font-size: 9.5pt; color: #0f172a; }
    .event-time { font-size: 8pt; color: #94a3b8; margin-top: 2px; }

    /* Info table */
    .info-table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
    .info-table td { padding: 6px 12px; border-bottom: 1px solid #f1f5f9; }
    .info-table td:first-child { font-weight: 600; color: #475569; width: 180px; }

    /* Footer */
    .footer { margin-top: 32px; padding-top: 12px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 8pt; color: #94a3b8; }

    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .cover { page-break-after: always; }
      .section { page-break-inside: avoid; }
    }
  `;

  // -- Cover ------------------------------------------------------------------

  // Every register is listed whether or not it holds rows. An incoming owner has
  // to be able to tell "this register is empty" from "this register was left out
  // of the document", and only an explicit line does that.
  const toc: Array<[string, string]> = [
    ['Tímayfirlit — hours & progress', `${(disciplines || []).length} disciplines`],
    ['Deliverables (Afurðir)', `${deliverables.length} rows`],
    ['Kostnaðaráætlun — cost estimates', `${estimates.length} revision(s)`],
    ['Open tasks', `${allOpenTasks.length} open`],
    ['RFI register', `${(rfis || []).length} rows`],
    ['Change orders', `${(changeOrders || []).length} rows`],
    ['Transmittal register', `${transmittals.length} rows`],
    ['Submittal register', `${(submittals || []).length} rows`],
    ['Risk register', `${(risks || []).length} rows`],
    ['Procurement (Útboð)', `${packages.length} packages`],
    ['Design coordination (Samræming)', `${milestones.length} gates · ${interfaces.length} interfaces`],
    ['Meeting minutes (Fundargerðir)', `${meetings.length} rows`],
    ['Key contacts', `${contacts.length} people`],
    ['Upcoming events', `${upcomingEvents.length} scheduled`],
    ['Key notes & decisions', `${notes.length} notes`],
  ];

  const coverHtml = `
    <div class="cover">
      <div class="cover-accent"></div>
      <div class="cover-label">Project Hand-Over Document</div>
      <div class="cover-title">${esc(project.name)}</div>
      <div class="cover-sub">${esc(project.description || 'Complete transition briefing for the incoming project owner')}</div>
      <table class="info-table" style="max-width:460px">
        ${(project as any).projectNr ? `<tr><td>Project No.</td><td style="font-weight:700">${esc((project as any).projectNr)}</td></tr>` : ''}
        <tr><td>Status</td><td><span class="badge ${project.status === 'active' ? 'badge-green' : 'badge-neutral'}">${esc((project.status || 'active').toUpperCase())}</span></td></tr>
        <tr><td>Budget</td><td>${money(project.budget)}</td></tr>
        <tr><td>Start Date</td><td>${fmtDate(project.startDate)}</td></tr>
        <tr><td>End Date</td><td>${fmtDate(project.endDate)}</td></tr>
        <tr><td>Generated</td><td>${formatDate(now)}</td></tr>
      </table>
      <div class="cover-completion">
        <div style="font-size:9pt;font-weight:700;color:#64748b">OVERALL COMPLETION</div>
        <div style="font-size:26pt;font-weight:800;color:${accent};line-height:1.1">${pct}%</div>
        <div class="progress-bar-bg"><div class="progress-bar-fill"></div></div>
        <div class="progress-label">${taskDone} of ${taskTotal} tasks completed${taskArchived > 0 ? ` · ${taskArchived} archived, excluded` : ''}</div>
      </div>
      <div class="toc">
        <div class="toc-head">Document contents</div>
        <div class="toc-grid">
          ${toc.map(([name, count]) => `<div class="toc-item"><span class="toc-name">${esc(name)}</span><span class="toc-count">${esc(count)}</span></div>`).join('')}
        </div>
      </div>
    </div>
  `;

  // -- Summary stats ----------------------------------------------------------

  const statsHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Project at a glance</div>
        <span class="section-count">As of ${formatDate(now)}</span>
      </div>
      <div class="stat-grid">
        <div class="stat-card stat-green">
          <div class="stat-value">${taskDone}</div>
          <div class="stat-label">Tasks Done</div>
          <div class="stat-sub">${pct}% complete</div>
        </div>
        <div class="stat-card stat-blue">
          <div class="stat-value">${taskInProgress + taskReview}</div>
          <div class="stat-label">In Flight</div>
          <div class="stat-sub">${taskInProgress} active · ${taskReview} in review</div>
        </div>
        <div class="stat-card stat-${taskBlocked > 0 ? 'red' : 'slate'}">
          <div class="stat-value">${taskBlocked}</div>
          <div class="stat-label">Blocked</div>
          <div class="stat-sub">${taskBlocked > 0 ? 'Needs attention' : 'Nothing blocked'}</div>
        </div>
        <div class="stat-card stat-amber">
          <div class="stat-value">${taskTodo}</div>
          <div class="stat-label">To Do</div>
          <div class="stat-sub">Not yet started</div>
        </div>
      </div>
      <div class="stat-grid">
        <div class="stat-card stat-${overdueRfis.length > 0 ? 'red' : 'blue'}">
          <div class="stat-value">${openRfis.length}</div>
          <div class="stat-label">Open RFIs</div>
          <div class="stat-sub">${overdueRfis.length} overdue · ${rfiWithCost} cost impact</div>
        </div>
        <div class="stat-card stat-${pendingCos.length > 0 ? 'amber' : 'slate'}">
          <div class="stat-value">${(changeOrders || []).length}</div>
          <div class="stat-label">Change Orders</div>
          <div class="stat-sub">${approvedCos.length} approved · ${pendingCos.length} pending</div>
        </div>
        <div class="stat-card stat-${criticalRisks.length > 0 ? 'red' : openRiskList.length > 0 ? 'amber' : 'slate'}">
          <div class="stat-value">${openRiskList.length}</div>
          <div class="stat-label">Open Risks</div>
          <div class="stat-sub">${criticalRisks.length} critical · ${highRisks.length} high</div>
        </div>
        <div class="stat-card stat-${overdueSubmittals.length > 0 ? 'red' : pendingSubmittals.length > 0 ? 'amber' : 'slate'}">
          <div class="stat-value">${(submittals || []).length}</div>
          <div class="stat-label">Submittals</div>
          <div class="stat-sub">${pendingSubmittals.length} pending · ${overdueSubmittals.length} overdue</div>
        </div>
      </div>
      <div class="stat-grid">
        <div class="stat-card stat-${pkgRed > 0 ? 'red' : pkgAmber > 0 ? 'amber' : 'slate'}">
          <div class="stat-value">${activePackages.length}</div>
          <div class="stat-label">Útboð Active</div>
          <div class="stat-sub">${pkgRed} red · ${pkgAmber} amber</div>
        </div>
        <div class="stat-card stat-${ifaceRed > 0 ? 'red' : ifaceAmber > 0 ? 'amber' : 'slate'}">
          <div class="stat-value">${openInterfaces.length}</div>
          <div class="stat-label">Open Interfaces</div>
          <div class="stat-sub">${ifaceRed} red · ${ifaceAmber} amber</div>
        </div>
        <div class="stat-card stat-${overdueDeliverables.length > 0 ? 'red' : 'indigo'}">
          <div class="stat-value">${openDeliverables.length}</div>
          <div class="stat-label">Open Deliverables</div>
          <div class="stat-sub">${overdueDeliverables.length} overdue</div>
        </div>
        <div class="stat-card stat-slate">
          <div class="stat-value">${transmittals.length}</div>
          <div class="stat-label">Transmittals</div>
          <div class="stat-sub">${txApproved} approved · ${txUnderReview} in review</div>
        </div>
      </div>
    </div>
  `;

  // -- Priority actions -------------------------------------------------------

  // A card that fires at zero ("0 Blocked tasks - unblock immediately") teaches
  // the reader to skip the section. Each card here has to be earned by a row.
  const recs: Array<{ color: string; title: string; body: string }> = [];
  const plural = (n: number, s: string) => `${n} ${s}${n !== 1 ? 's' : ''}`;

  if (taskBlocked > 0) recs.push({ color: '#dc2626', title: plural(taskBlocked, 'Blocked task'), body: 'Identify root causes and unblock - these are stalling progress.' });
  if (overdueRfis.length > 0) recs.push({ color: '#dc2626', title: plural(overdueRfis.length, 'Overdue RFI'), body: 'Past the response deadline. Respond or delegate within 48 hours.' });
  else if (openRfis.length > 0) recs.push({ color: '#2563eb', title: plural(openRfis.length, 'Open RFI'), body: 'Monitor response deadlines and follow up with the issuing party.' });
  if (pendingCos.length > 0) recs.push({ color: '#d97706', title: plural(pendingCos.length, 'Pending CO'), body: `${money(totalPendingValue)} awaiting approval. Review scope, then authorise or reject.` });
  if (criticalRisks.length > 0) recs.push({ color: '#ef4444', title: plural(criticalRisks.length, 'Critical risk'), body: 'Risk score 15 or above. Immediate mitigation required.' });
  else if (openRiskList.length > 0) recs.push({ color: '#f59e0b', title: plural(openRiskList.length, 'Open risk'), body: 'Review the register and confirm each mitigation still has an owner.' });
  if (overdueSubmittals.length > 0) recs.push({ color: '#f59e0b', title: plural(overdueSubmittals.length, 'Overdue submittal'), body: 'Past due date. Chase reviewers for feedback immediately.' });
  if (ifaceRed > 0) recs.push({ color: '#dc2626', title: plural(ifaceRed, 'Red interface'), body: 'Blocked or overdue cross-discipline handoffs - these gate the design programme.' });
  if (pkgRed > 0) recs.push({ color: '#dc2626', title: `${plural(pkgRed, 'Útboð package')} at risk`, body: 'Bid validity expired, or close date passed with no submission. Check before award.' });
  if (overdueDeliverables.length > 0) recs.push({ color: '#ea580c', title: plural(overdueDeliverables.length, 'Overdue deliverable'), body: 'Past the planned due date and not yet issued.' });
  if (txUnderReview > 0) recs.push({ color: '#7c3aed', title: `${plural(txUnderReview, 'Transmittal')} under review`, body: 'Follow up with recipients for approval or feedback.' });
  if (upcomingEvents.length > 0) recs.push({ color: '#16a34a', title: 'Review the schedule', body: `${plural(upcomingEvents.length, 'upcoming event')}. Confirm attendance and ownership of each milestone.` });
  if (notes.length > 0) recs.push({ color: '#0891b2', title: 'Read the key notes', body: `${plural(notes.length, 'note')} carry decisions and context that no task list shows.` });

  const recsHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Priority actions for the incoming owner</div>
        <span class="section-count">${plural(recs.length, 'item')}</span>
      </div>
      ${recs.length === 0
        ? '<p style="color:#94a3b8;font-style:italic;font-size:9pt">Nothing outstanding across any register at the time of generation.</p>'
        : `<div class="rec-grid">${recs.map((r) => `
          <div class="rec-card">
            <div class="rec-dot" style="background:${r.color}"></div>
            <div>
              <div class="rec-title">${esc(r.title)}</div>
              <div class="rec-body">${esc(r.body)}</div>
            </div>
          </div>`).join('')}</div>`}
    </div>
  `;

  // -- Key contacts -----------------------------------------------------------

  const contactRows = contacts.length === 0
    ? emptyRow(4, 'No contacts linked to this project.')
    : contacts.map((c: any) => `
        <tr>
          <td><div class="title-cell">${esc(c.name)}</div>${c.role ? `<div class="sub-cell">${esc(c.role)}</div>` : ''}</td>
          <td>${esc(c.company) || '—'}</td>
          <td>${esc(c.email) || '—'}</td>
          <td>${esc(c.phone) || '—'}</td>
        </tr>`).join('');

  const contactsHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Key contacts</div>
        <span class="section-count">${contacts.length} linked to this project</span>
      </div>
      <table>
        <thead><tr><th>Name / Role</th><th style="width:130px">Company</th><th style="width:150px">Email</th><th style="width:100px">Phone</th></tr></thead>
        <tbody>${contactRows}</tbody>
      </table>
    </div>
  `;

  // -- Deliverables (Afurðir) -------------------------------------------------

  const deliverableRows = deliverables.length === 0
    ? emptyRow(6, 'No deliverables recorded for this project.')
    : deliverables.map((d: any) => {
        const od = isOverdueDeliverable(d, now);
        return `<tr>
          <td class="col-no">${esc(rowRef(d.code, String(d.id).slice(0, 6)))}</td>
          <td><div class="title-cell">${esc(d.title)}</div>${d.phase || d.division ? `<div class="sub-cell">${esc([d.phase, d.division].filter(Boolean).join(' · '))}</div>` : ''}</td>
          <td class="col-status">${statusBadge(d.status, DELIVERABLE_STATUS)}</td>
          <td style="text-align:right">${d.plannedHours > 0 ? `${Number(d.actualHours || 0).toFixed(0)} / ${Number(d.plannedHours).toFixed(0)}` : '—'}</td>
          <td style="text-align:center">${d.revisionCount > 0 ? `Rev ${d.revisionCount}` : '—'}</td>
          <td class="col-date${od ? ' overdue' : ''}">${fmtDate(d.plannedDue)}</td>
        </tr>`;
      }).join('');

  // -- Kostnaðaráætlun (cost estimates) ---------------------------------------
  //
  // Renders every revision with the vísitala its rates are quoted at. A total
  // without its price level cannot be compared to anything or quoted to a
  // client, and an incoming PM has no way to recover it after the fact.
  const estimateRows = estimates.length === 0
    ? emptyRow(5, 'No cost estimate recorded for this project.')
    : [...estimates]
        .sort((a: any, b: any) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
        .map((e: any) => {
          const stamp = readIndexStamp(hydrateStoredEstimate(e));
          const stale = isStaleIndex(stamp, now);
          return `<tr>
            <td class="col-no">v${esc(String(e.version ?? 1))}</td>
            <td><div class="title-cell">${esc(e.title || 'Untitled')}</div>${e.notes ? `<div class="sub-cell">${esc(String(e.notes).slice(0, 140))}</div>` : ''}</td>
            <td style="text-align:right">${esc(formatCurrency(Number(e.grandTotal) || 0, 'ISK'))}</td>
            <td class="col-status${stale ? ' overdue' : ''}">${esc(formatIndexStamp(stamp))}</td>
            <td class="col-date">${fmtDate(e.updatedAt)}</td>
          </tr>`;
        }).join('');

  const estimatesHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Kostnaðaráætlun — cost estimates</div>
        <span class="section-count">${estimates.length} revision(s)${latestEstimate ? ` · latest ${esc(formatCurrency(Number(latestEstimate.grandTotal) || 0, 'ISK'))}` : ''}</span>
      </div>
      <table>
        <thead><tr><th style="width:44px">Ver</th><th>Title</th><th style="width:150px;text-align:right">Grand total</th><th class="col-status">Price level (vísitala)</th><th class="col-date">Updated</th></tr></thead>
        <tbody>${estimateRows}</tbody>
      </table>
    </div>
  `;

  const deliverablesHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Deliverables — Afurðir</div>
        <span class="section-count">${deliverables.length} total · ${openDeliverables.length} open · ${overdueDeliverables.length} overdue</span>
      </div>
      <table>
        <thead><tr><th>Code</th><th>Title / Phase</th><th class="col-status">Status</th><th style="width:92px;text-align:right">Hrs act/plan</th><th style="width:60px;text-align:center">Rev</th><th class="col-date">Planned due</th></tr></thead>
        <tbody>${deliverableRows}</tbody>
      </table>
    </div>
  `;

  // -- Open tasks -------------------------------------------------------------

  const TASK_STATUS_MAP: Record<string, string> = {
    done: 'badge-green', in_progress: 'badge-blue', 'in-progress': 'badge-blue',
    review: 'badge-yellow', blocked: 'badge-red', todo: 'badge-neutral',
  };
  const taskRows = openTaskList.length === 0
    ? emptyRow(4, 'No open tasks - everything is completed or archived.')
    : openTaskList.map((t) => `
        <tr>
          <td class="col-status">${statusBadge(t.status, TASK_STATUS_MAP)}</td>
          <td><div class="title-cell">${esc(t.title)}</div>${taskOwner(t) ? `<div class="sub-cell">${esc(taskOwner(t))}</div>` : ''}</td>
          <td style="${PRIORITY_STYLE[t.priority || 'medium'] || ''}">${esc(t.priority || '—')}</td>
          <td class="col-date${t.dueDate && new Date(t.dueDate).getTime() < now ? ' overdue' : ''}">${fmtDate(t.dueDate)}</td>
        </tr>`).join('');

  const tasksHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Open tasks</div>
        <span class="section-count">${openTaskList.length} shown${allOpenTasks.length > openTaskList.length ? ` of ${allOpenTasks.length}` : ''}</span>
      </div>
      <table>
        <thead><tr><th class="col-status">Status</th><th>Title / Assignee</th><th style="width:70px">Priority</th><th class="col-date">Due</th></tr></thead>
        <tbody>${taskRows}</tbody>
      </table>
    </div>
  `;

  // -- RFI register -----------------------------------------------------------

  const rfiRows = (rfis || []).length === 0
    ? emptyRow(6, 'No RFIs recorded for this project.')
    : (rfis || []).map((r) => {
        const od = isOverdueRfi(r, now);
        return `<tr>
          <td class="col-no">${esc(rowRef(r.rfiNo, r.id.slice(0, 6)))}</td>
          <td><div class="title-cell">${esc(r.subject || '—')}</div>${r.raisedBy ? `<div class="sub-cell">${esc(r.raisedBy)}</div>` : ''}</td>
          <td class="col-status">${statusBadge(r.status, RFI_STATUS)}</td>
          <td style="${PRIORITY_STYLE[r.priority || 'medium'] || ''}">${esc(r.priority || '—')}</td>
          <td class="col-date${od ? ' overdue' : ''}">${fmtDate(r.responseDue)}</td>
          <td>${r.costImpact ? '<span class="badge badge-red">Cost Impact</span>' : ''}</td>
        </tr>`;
      }).join('');

  const rfiHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">RFI register</div>
        <span class="section-count">${(rfis || []).length} total · ${openRfis.length} open · ${overdueRfis.length} overdue</span>
      </div>
      <table>
        <thead><tr><th>RFI No.</th><th>Subject / Raised by</th><th class="col-status">Status</th><th style="width:70px">Priority</th><th class="col-date">Due</th><th style="width:90px">Impact</th></tr></thead>
        <tbody>${rfiRows}</tbody>
      </table>
    </div>
  `;

  // -- Change orders ----------------------------------------------------------

  const coRows = (changeOrders || []).length === 0
    ? emptyRow(5, 'No change orders recorded for this project.')
    : (changeOrders || []).map((c) => `
        <tr>
          <td class="col-no">${esc(rowRef(c.coNumber, c.coNo, c.id.slice(0, 6)))}</td>
          <td><div class="title-cell">${esc(c.title || '—')}</div>${coRaisedBy(c) ? `<div class="sub-cell">${esc(coRaisedBy(c))}</div>` : ''}</td>
          <td class="col-status">${statusBadge(c.status, CO_STATUS)}</td>
          <td class="col-value">${money(coValue(c))}</td>
          <td class="col-date">${fmtDate(c.dateApproved ?? c.dateRaised ?? c.dateSubmitted)}</td>
        </tr>`).join('');

  const coHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Change orders</div>
        <span class="section-count">${(changeOrders || []).length} total · Approved ${money(totalApprovedValue)} · Pending ${money(totalPendingValue)}</span>
      </div>
      <table>
        <thead><tr><th>CO No.</th><th>Title / Requested by</th><th class="col-status">Status</th><th class="col-value">Value</th><th class="col-date">Submitted</th></tr></thead>
        <tbody>${coRows}</tbody>
      </table>
    </div>
  `;

  // -- Transmittals -----------------------------------------------------------

  const txRows = transmittals.length === 0
    ? emptyRow(4, 'No transmittals recorded for this project.')
    : transmittals.map((t: any) => `
        <tr>
          <td class="col-no">${esc(rowRef(t.refNo, String(t.id ?? '').slice(0, 6)))}</td>
          <td><div class="title-cell">${esc(t.title || '—')}</div>${peopleList(t.sentTo) ? `<div class="sub-cell">${esc(peopleList(t.sentTo))}</div>` : ''}</td>
          <td class="col-status">${statusBadge(t.status || 'draft', TX_STATUS)}</td>
          <td class="col-date">${fmtDate(t.sentDate)}</td>
        </tr>`).join('');

  const txHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Transmittal register</div>
        <span class="section-count">${transmittals.length} total · ${txApproved} approved · ${txUnderReview} under review</span>
      </div>
      <table>
        <thead><tr><th>Ref No.</th><th>Title / Sent to</th><th class="col-status">Status</th><th class="col-date">Date sent</th></tr></thead>
        <tbody>${txRows}</tbody>
      </table>
    </div>
  `;

  // -- Submittals -------------------------------------------------------------

  const SUBMITTAL_TYPE_LABELS: Record<string, string> = {
    shop_drawing: 'Shop Drawing', product_data: 'Product Data', sample: 'Sample',
    calculation: 'Calculation', report: 'Report', other: 'Other',
  };
  const SUBMITTAL_STATUS: Record<string, string> = {
    draft: 'badge-neutral', submitted: 'badge-blue', under_review: 'badge-yellow',
    approved: 'badge-green', approved_as_noted: 'badge-blue', rejected: 'badge-red', revise_resubmit: 'badge-red',
  };
  const SUBMITTAL_STATUS_LABELS: Record<string, string> = {
    draft: 'Draft', submitted: 'Submitted', under_review: 'Under Review',
    approved: 'Approved', approved_as_noted: 'Appr. as Noted', rejected: 'Rejected', revise_resubmit: 'Revise & Resubmit',
  };
  const submittalRows = (submittals || []).length === 0
    ? emptyRow(5, 'No submittals recorded for this project.')
    : (submittals || []).map((s) => {
        const od = isOverdueSubmittal(s, now);
        return `<tr>
          <td class="col-no" style="width:96px">${esc(s.submittalNumber ? `#${s.submittalNumber}` : rowRef(s.id.slice(0, 6)))}${s.revision ? ` ${esc(`Rev ${s.revision}`)}` : ''}</td>
          <td><div class="title-cell">${esc(s.title)}</div><div class="sub-cell">${esc(peopleList(s.submittedBy))}${peopleList(s.submittedTo) ? ` → ${esc(peopleList(s.submittedTo))}` : ''}</div></td>
          <td>${esc(SUBMITTAL_TYPE_LABELS[s.submittalType] || s.submittalType)}</td>
          <td class="col-status">${statusBadge(s.status, SUBMITTAL_STATUS, SUBMITTAL_STATUS_LABELS[s.status] || s.status)}</td>
          <td class="col-date${od ? ' overdue' : ''}">${fmtDate(s.dueDate)}</td>
        </tr>`;
      }).join('');

  const submittalHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Submittal register</div>
        <span class="section-count">${(submittals || []).length} total · ${pendingSubmittals.length} pending · ${overdueSubmittals.length} overdue</span>
      </div>
      <table>
        <thead><tr><th style="width:96px">No. / Rev</th><th>Title / From → To</th><th style="width:90px">Type</th><th class="col-status">Status</th><th class="col-date">Due date</th></tr></thead>
        <tbody>${submittalRows}</tbody>
      </table>
    </div>
  `;

  // -- Risk register ----------------------------------------------------------

  // Bands come from riskStatus.ts so the register, the PDF and Atlas agree.
  const riskLevelLabel = (score: number) => RISK_LEVEL_LABEL[riskLevel(score)];
  const riskLevelColor = (score: number) => RISK_LEVEL_COLOR[riskLevel(score)];
  const riskRows = (risks || []).length === 0
    ? emptyRow(6, 'No risks logged for this project.')
    : (risks || []).map((r) => `
        <tr>
          <td style="font-weight:700;color:${riskLevelColor(r.riskScore)}">${riskLevelLabel(r.riskScore)}</td>
          <td><div class="title-cell">${esc(r.title)}</div>${r.owner ? `<div class="sub-cell">Owner: ${esc(r.owner)}</div>` : ''}</td>
          <td>${esc(r.category)}</td>
          <td style="text-align:center">${r.likelihood} × ${r.impact}</td>
          <td style="text-align:center;font-weight:700;color:${riskLevelColor(r.riskScore)}">${r.riskScore}</td>
          <td class="col-status">${statusBadge(r.status, { open: 'badge-yellow', mitigated: 'badge-blue', closed: 'badge-green', accepted: 'badge-neutral' })}</td>
        </tr>
        ${r.mitigation ? `<tr><td></td><td colspan="5" style="font-size:8pt;color:#64748b;padding-top:0;padding-bottom:6px"><em>Mitigation:</em> ${esc(r.mitigation)}</td></tr>` : ''}`).join('');

  const riskHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Risk register</div>
        <span class="section-count">${(risks || []).length} total · ${openRiskList.length} open · ${criticalRisks.length} critical</span>
      </div>
      <table>
        <thead><tr><th style="width:70px">Level</th><th>Title / Owner</th><th style="width:80px">Category</th><th style="width:80px;text-align:center">L × I</th><th style="width:60px;text-align:center">Score</th><th class="col-status">Status</th></tr></thead>
        <tbody>${riskRows}</tbody>
      </table>
    </div>
  `;

  // -- Procurement (Útboð) ----------------------------------------------------

  const pkgRows = packages.length === 0
    ? emptyRow(6, 'No procurement packages recorded for this project.')
    : packages.map((p) => {
        const rag = pkgRag.get(p.id)!;
        const mine = bidders.filter((b) => b.packageId === p.id);
        const submitted = mine.filter((b) => b.bidSubmittedDate).length;
        return `<tr>
          <td class="col-no">${esc(p.packageNo)}</td>
          <td><div class="title-cell">${esc(p.name)}</div><div class="sub-cell">${esc([p.category, p.respLead].filter(Boolean).join(' · '))}</div></td>
          <td class="col-status">${statusBadge(p.status, PKG_STATUS)}</td>
          <td>${ragDot(rag.status, rag.reason)}</td>
          <td style="text-align:center">${mine.length > 0 ? `${submitted}/${mine.length}` : '—'}</td>
          <td class="col-date">${fmtDate(p.extensionDate ?? p.bidCloseDate)}</td>
        </tr>`;
      }).join('');

  // A bidder whose validity is expiring is the most expensive single thing to
  // miss at handover, so it is called out rather than buried in a package row.
  const atRiskBidders = bidders
    .map((b) => {
      const pkg = packages.find((p) => p.id === b.packageId);
      return pkg ? { b, pkg, rag: calculateBidderTrafficLight(b, pkg) } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null && x.rag.status !== 'green');

  const bidderHtml = atRiskBidders.length === 0 ? '' : `
      <table style="margin-top:4px">
        <thead>
          <tr><th colspan="4" class="subhead">Bidders needing attention</th></tr>
          <tr><th>Package</th><th>Bidder</th><th class="col-value">Bid</th><th>Why</th></tr>
        </thead>
        <tbody>${atRiskBidders.map(({ b, pkg, rag }) => `
          <tr>
            <td class="col-no">${esc(pkg.packageNo)}</td>
            <td><div class="title-cell">${esc(b.companyName)}</div>${b.contactPerson ? `<div class="sub-cell">${esc(b.contactPerson)}</div>` : ''}</td>
            <td class="col-value">${money(b.bidAmount, b.currency || 'ISK')}</td>
            <td>${ragDot(rag.status, rag.reason)}</td>
          </tr>`).join('')}</tbody>
      </table>`;

  const procurementHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Procurement — Útboð</div>
        <span class="section-count">${packages.length} packages · ${activePackages.length} active · ${pkgRed} red · ${pkgAmber} amber</span>
      </div>
      <table>
        <thead><tr><th>Pkg No.</th><th>Name / Category</th><th class="col-status">Status</th><th>Traffic light</th><th style="width:70px;text-align:center">Bids in</th><th class="col-date">Close</th></tr></thead>
        <tbody>${pkgRows}</tbody>
      </table>
      ${bidderHtml}
    </div>
  `;

  // -- Design coordination (Samræming) ----------------------------------------

  const gateRows = milestones.length === 0
    ? emptyRow(5, 'No coordination gates defined for this project.')
    : [...milestones].sort((a, b) => a.sequence - b.sequence).map((g) => {
        const rag = calculateGateTrafficLight(g, interfaces);
        return `<tr>
          <td style="text-align:center;font-weight:700;color:#475569">${g.sequence}</td>
          <td><div class="title-cell">${esc(g.name)}</div>${g.description ? `<div class="sub-cell">${esc(g.description)}</div>` : ''}</td>
          <td class="col-status">${statusBadge(g.status, GATE_STATUS, GATE_LABEL[g.status] || g.status)}</td>
          <td>${ragDot(rag.status, rag.reason)}</td>
          <td class="col-date">${fmtDate(g.targetDate)}</td>
        </tr>`;
      }).join('');

  // Only handoffs still live: an accepted interface is history, and the reader
  // needs the ones that can still bite. Worst traffic light first.
  const RAG_RANK = { red: 0, yellow: 1, green: 2 } as const;
  const liveInterfaces = [...openInterfaces]
    .sort((a, b) => RAG_RANK[ifaceRag.get(a.id)!.status] - RAG_RANK[ifaceRag.get(b.id)!.status])
    .slice(0, 25);

  const ifaceRows = interfaces.length === 0
    ? emptyRow(5, 'No cross-discipline interfaces recorded for this project.')
    : liveInterfaces.length === 0
      ? emptyRow(5, 'All recorded interfaces have been accepted.')
      : liveInterfaces.map((i) => {
          const rag = ifaceRag.get(i.id)!;
          return `<tr>
            <td><div class="title-cell">${esc(i.title)}</div>${i.owner ? `<div class="sub-cell">Owner: ${esc(i.owner)}</div>` : ''}</td>
            <td class="sub-cell">${esc(i.providerLabel)} → ${esc(i.consumerLabel)}</td>
            <td class="col-status">${statusBadge(i.status, IFACE_STATUS, IFACE_LABEL[i.status] || i.status)}</td>
            <td>${ragDot(rag.status, rag.reason)}</td>
            <td class="col-date">${fmtDate(i.neededBy)}</td>
          </tr>`;
        }).join('');

  const coordinationHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Design coordination — Samræming</div>
        <span class="section-count">${milestones.length} gates · ${interfaces.length} interfaces · ${ifaceRed} red · ${ifaceAmber} amber</span>
      </div>
      <table>
        <thead><tr><th style="width:36px;text-align:center">#</th><th>Gate</th><th class="col-status">Status</th><th>Traffic light</th><th class="col-date">Target</th></tr></thead>
        <tbody>${gateRows}</tbody>
      </table>
      <table style="margin-top:4px">
        <thead>
          <tr><th colspan="5" class="subhead">Open interfaces${openInterfaces.length > liveInterfaces.length ? ` — ${liveInterfaces.length} of ${openInterfaces.length}, worst first` : ''}</th></tr>
          <tr><th>Handoff</th><th style="width:150px">Provider → Consumer</th><th class="col-status">Status</th><th>Traffic light</th><th class="col-date">Needed by</th></tr>
        </thead>
        <tbody>${ifaceRows}</tbody>
      </table>
    </div>
  `;

  // -- Meeting minutes (Fundargerðir) -----------------------------------------

  const meetingRows = meetings.length === 0
    ? emptyRow(4, 'No meeting minutes recorded for this project.')
    : [...meetings]
        .sort((a: any, b: any) => (b.createdAt || 0) - (a.createdAt || 0))
        .slice(0, 12)
        .map((m: any) => {
          const summary = String(m.summary || '');
          return `<tr>
            <td class="col-no">${esc(rowRef(m.meetingNo) || '—')}</td>
            <td><div class="title-cell">${esc(m.meetingTitle || m.title || '—')}</div>${summary ? `<div class="sub-cell">${esc(summary.slice(0, 160))}${summary.length > 160 ? '…' : ''}</div>` : ''}</td>
            <td style="text-transform:uppercase;font-size:8pt;color:#64748b">${esc(m.language || '')}</td>
            <td class="col-date">${esc(m.meetingDate || '') || fmtDate(m.createdAt)}</td>
          </tr>`;
        }).join('');

  const meetingsHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Meeting minutes — Fundargerðir</div>
        <span class="section-count">${meetings.length} recorded${meetings.length > 12 ? ' · 12 most recent shown' : ''}</span>
      </div>
      <table>
        <thead><tr><th>No.</th><th>Meeting / Summary</th><th style="width:52px">Lang</th><th class="col-date">Date</th></tr></thead>
        <tbody>${meetingRows}</tbody>
      </table>
    </div>
  `;

  // -- Events -----------------------------------------------------------------

  const eventsHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Upcoming events &amp; milestones</div>
        <span class="section-count">${upcomingEvents.length} scheduled</span>
      </div>
      ${upcomingEvents.length === 0
        ? '<p style="color:#94a3b8;font-style:italic;font-size:9pt">No upcoming events scheduled.</p>'
        : upcomingEvents.map((e) => {
          const d = new Date(e.startDate);
          return `<div class="event-item">
            <div class="event-date-block">
              <div class="event-day">${d.getDate()}</div>
              <div class="event-month">${MONTHS_IS[d.getMonth()]}</div>
            </div>
            <div>
              <div class="event-title">${esc(e.title)}</div>
              <div class="event-time">${formatTime(d)}</div>
            </div>
          </div>`;
        }).join('')}
    </div>
  `;

  // -- Notes ------------------------------------------------------------------

  const notesHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Key notes &amp; decisions</div>
        <span class="section-count">${Math.min(notes.length, 8)} of ${notes.length}</span>
      </div>
      ${notes.length === 0
        ? '<p style="color:#94a3b8;font-style:italic;font-size:9pt">No notes recorded for this project.</p>'
        : notes.slice(0, 8).map((n) => `
          <div class="note-card">
            <div class="note-title">${esc(n.title)}</div>
            <div class="note-body">${esc((n.content || '').substring(0, 300))}${(n.content || '').length > 300 ? '…' : ''}</div>
          </div>`).join('')}
    </div>
  `;

  // -- Discipline hours (Tímayfirlit) -----------------------------------------

  const actualsMapHO = new Map<string, number>();
  for (const a of (disciplineActuals || [])) {
    const id = a.disciplineId as string;
    actualsMapHO.set(id, (actualsMapHO.get(id) || 0) + (a.actualHours as number));
  }

  const discRows = (disciplines || []).map((d: any) => {
    const bac = d.plannedHours as number || 0;
    const ac = actualsMapHO.get(d.id as string) || 0;
    const ev = bac * ((d.progressPct as number || 0) / 100);
    const cpi = ac > 0 ? ev / ac : 0;
    const eac = cpi > 0 ? bac / cpi : bac;
    const ratio = bac > 0 ? ((ac / bac) * 100).toFixed(1) + '%' : '—';
    const cpiStr = cpi > 0 ? cpi.toFixed(2) : '—';
    const cpiColor = cpi > 0 && cpi < 0.7 ? '#dc2626' : cpi > 0 && cpi < 0.9 ? '#ca8a04' : cpi >= 0.9 ? '#16a34a' : '#94a3b8';
    return `<tr>
      <td style="color:#475569;font-weight:700">${esc(d.nr || '—')}</td>
      <td style="font-weight:600">${esc(d.name)}</td>
      <td style="text-align:right">${bac > 0 ? bac.toFixed(1) : '—'}</td>
      <td style="text-align:right">${ac > 0 ? ac.toFixed(1) : '—'}</td>
      <td style="text-align:right">${ratio}</td>
      <td style="text-align:right">${d.progressPct > 0 ? d.progressPct + '%' : '—'}</td>
      <td style="text-align:right;font-weight:700;color:${cpiColor}">${cpiStr}</td>
      <td style="text-align:right">${eac > 0 ? eac.toFixed(1) : '—'}</td>
    </tr>`;
  }).join('');

  const totalBACho = (disciplines || []).reduce((s: number, d: any) => s + (d.plannedHours || 0), 0);
  const totalACho = [...actualsMapHO.values()].reduce((s, v) => s + v, 0);
  const totalEVho = (disciplines || []).reduce((s: number, d: any) => {
    return s + (d.plannedHours || 0) * ((d.progressPct || 0) / 100);
  }, 0);
  const overallCPIho = totalACho > 0 ? totalEVho / totalACho : 0;

  // Rendered even when empty. It was the one section that disappeared instead,
  // which contradicts the contents index on the cover — a reader who sees
  // "Tímayfirlit … 0 disciplines" listed and then no section cannot tell
  // whether the hours were never tracked or the section was left out.
  const disciplineHtml = (disciplines || []).length === 0 ? `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Tímayfirlit — hours &amp; progress</div>
        <span class="section-count">No disciplines set up</span>
      </div>
      <p style="color:#94a3b8;font-style:italic;font-size:9pt">No discipline hours are tracked for this project, so there is no BAC/AC/CPI position to hand over.</p>
    </div>
  ` : `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Tímayfirlit — hours &amp; progress</div>
        <span class="section-count">${(disciplines || []).length} disciplines · BAC ${totalBACho.toFixed(1)} h · AC ${totalACho.toFixed(1)} h · CPI ${overallCPIho > 0 ? overallCPIho.toFixed(2) : '—'}</span>
      </div>
      <table>
        <thead><tr>
          <th style="width:40px">Nr.</th><th>Heiti verkhluta</th>
          <th style="text-align:right;width:70px">BAC (h)</th>
          <th style="text-align:right;width:70px">AC (h)</th>
          <th style="text-align:right;width:65px">AC/BAC</th>
          <th style="text-align:right;width:75px">Framvinda</th>
          <th style="text-align:right;width:55px">CPI</th>
          <th style="text-align:right;width:70px">EAC (h)</th>
        </tr></thead>
        <tbody>${discRows || emptyRow(8, 'No discipline data.')}
        <tr style="font-weight:700;background:#f8fafc;border-top:2px solid #e2e8f0">
          <td colspan="2" style="text-align:right;font-size:8pt;color:#64748b;text-transform:uppercase;padding:5px 8px">Samtals</td>
          <td style="text-align:right;padding:5px 8px">${totalBACho.toFixed(1)}</td>
          <td style="text-align:right;padding:5px 8px">${totalACho.toFixed(1)}</td>
          <td style="text-align:right;padding:5px 8px">${totalBACho > 0 ? ((totalACho / totalBACho) * 100).toFixed(1) + '%' : '—'}</td>
          <td></td>
          <td style="text-align:right;padding:5px 8px;color:${overallCPIho > 0 && overallCPIho < 0.7 ? '#dc2626' : overallCPIho > 0 && overallCPIho < 0.9 ? '#ca8a04' : '#16a34a'}">${overallCPIho > 0 ? overallCPIho.toFixed(2) : '—'}</td>
          <td style="text-align:right;padding:5px 8px">${overallCPIho > 0 ? (totalBACho / overallCPIho).toFixed(1) : totalBACho.toFixed(1)}</td>
        </tr>
        </tbody>
      </table>
    </div>
  `;

  const footerHtml = `
    <div class="footer">
      <span>${esc(project.name)} — Project Hand-Over Document</span>
      <span>Generated ${formatDate(now)} · Gunnars Notebook</span>
    </div>
  `;

  // -- Assemble & print -------------------------------------------------------

  const html = `<!DOCTYPE html>
<html lang="is">
<head>
<meta charset="UTF-8">
<title>${esc(project.name)} — Hand-Over</title>
<style>${css}</style>
</head>
<body>
  ${coverHtml}
  ${statsHtml}
  ${recsHtml}
  ${contactsHtml}
  ${disciplineHtml}
  ${deliverablesHtml}
  ${estimatesHtml}
  ${tasksHtml}
  ${rfiHtml}
  ${coHtml}
  ${txHtml}
  ${submittalHtml}
  ${riskHtml}
  ${procurementHtml}
  ${coordinationHtml}
  ${meetingsHtml}
  ${eventsHtml}
  ${notesHtml}
  ${footerHtml}
</body>
</html>`;

  onProgress?.('Opening print dialog…');

  // `printHtmlReport` is the one iframe-print path (window.open is blocked in
  // WebView2). It returns false rather than throwing, so the caller is told.
  if (!printHtmlReport(html)) {
    throw new Error('Could not open the print frame.');
  }

  onProgress?.('Print dialog opened');
}

/**
 * The registers this document covers. Exported so `handoverCoverage.test.ts` can
 * assert the list against the app's register set - a register added to the app
 * and forgotten here would otherwise silently vanish from every handover.
 */
export const HANDOVER_SECTIONS = [
  'tasks', 'rfi', 'changeOrders', 'transmittals', 'submittals', 'risks',
  'procurement', 'coordination', 'contacts', 'meetingMinutes', 'deliverables',
  'disciplines', 'events', 'notes', 'costEstimates',
] as const;
