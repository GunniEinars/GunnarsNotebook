/**
 * Handover Service
 *
 * Generates a styled HTML handover document and triggers the system print dialog
 * (user can save as PDF). Uses iframe-based printing — works in Tauri WebView
 * where window.open() is blocked.
 */

import { tauriAdapter } from './tauriAdapter';
const invoke = (cmd: string, args?: any) => tauriAdapter.invoke(cmd, args);

// ── Types ─────────────────────────────────────────────────────────────────────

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

interface ChangeOrder {
  id: string;
  coNo?: string;
  title?: string;
  status: string;
  value?: number;
  requestedBy?: string;
  dateSubmitted?: number;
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

// ── Helpers ───────────────────────────────────────────────────────────────────

const fmt = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

const fmtDate = (v: string | number | undefined) => {
  if (!v) return '—';
  try { return new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); }
  catch { return '—'; }
};

const statusBadge = (status: string, map: Record<string, string>): string => {
  const cls = map[status] || 'badge-neutral';
  return `<span class="badge ${cls}">${status.replace(/_/g, ' ')}</span>`;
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
const PRIORITY_STYLE: Record<string, string> = {
  critical: 'color:#dc2626;font-weight:700',
  high: 'color:#ea580c;font-weight:600',
  medium: 'color:#ca8a04',
  low: 'color:#16a34a',
};

// ── Main Export ───────────────────────────────────────────────────────────────

export async function exportHandoverAsPDF(
  projectId: string,
  onProgress?: (status: string) => void
): Promise<void> {
  onProgress?.('Loading project data…');

  const [project, tasks, allNotes, events, rfis, changeOrders, risks, submittals, disciplines, disciplineActuals, transmittalList] = await Promise.all([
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
  ]);

  onProgress?.('Building document…');

  const notes = (allNotes || []).filter(
    (n) => n.projectId === projectId && (!n.metadata?.type || n.metadata.type !== 'transmittal')
  );
  const transmittals = (transmittalList || []) as any[];

  const now = Date.now();

  // ── Stats ──────────────────────────────────────────────────────────────────

  const taskDone = (tasks || []).filter((t) => t.status === 'done').length;
  const taskInProgress = (tasks || []).filter((t) => ['in_progress', 'in-progress'].includes(t.status)).length;
  const taskReview = (tasks || []).filter((t) => t.status === 'review').length;
  const taskBlocked = (tasks || []).filter((t) => t.status === 'blocked').length;
  const taskTodo = (tasks || []).filter((t) => t.status === 'todo').length;
  const taskTotal = (tasks || []).length;
  const pct = taskTotal > 0 ? Math.round((taskDone / taskTotal) * 100) : 0;

  const openRfis = (rfis || []).filter((r) => !['answered', 'closed'].includes(r.status));
  const overdueRfis = openRfis.filter((r) => r.responseDue && r.responseDue < now);
  const rfiWithCost = (rfis || []).filter((r) => r.costImpact).length;

  const pendingCos = (changeOrders || []).filter((c) => ['submitted', 'under_review', 'pending'].includes(c.status));
  const approvedCos = (changeOrders || []).filter((c) => c.status === 'approved');
  const totalApprovedValue = approvedCos.reduce((s, c) => s + (c.value || 0), 0);
  const totalPendingValue = pendingCos.reduce((s, c) => s + (c.value || 0), 0);

  const txApproved = (transmittals || []).filter((t: any) => t.status === 'approved').length;
  const txUnderReview = (transmittals || []).filter((t: any) => t.status === 'under_review').length;

  // Risk stats
  const openRiskList = (risks || []).filter((r) => r.status === 'open');
  const criticalRisks = openRiskList.filter((r) => r.riskScore >= 15);
  const highRisks = openRiskList.filter((r) => r.riskScore >= 9 && r.riskScore < 15);

  // Submittal stats
  const pendingSubmittals = (submittals || []).filter((s) => ['submitted', 'under_review'].includes(s.status));
  const overdueSubmittals = (submittals || []).filter((s) =>
    s.dueDate && s.dueDate < now && !['approved', 'approved_as_noted', 'rejected'].includes(s.status)
  );

  const upcomingEvents = (events || [])
    .filter((e) => new Date(e.startDate).getTime() >= now)
    .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
    .slice(0, 8);

  const openTaskList = (tasks || [])
    .filter((t) => !['done'].includes(t.status))
    .sort((a, b) => {
      const order = ['blocked', 'in_progress', 'in-progress', 'review', 'todo'];
      return order.indexOf(a.status) - order.indexOf(b.status);
    })
    .slice(0, 20);

  const accent = project.color || '#6366f1';

  // ── CSS ────────────────────────────────────────────────────────────────────

  const css = `
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    @page { size: A4; margin: 18mm 15mm 18mm 15mm; }
    body { font-family: 'Segoe UI', system-ui, sans-serif; font-size: 10pt; color: #1e293b; background: #fff; }

    /* ── Cover ── */
    .cover { min-height: 210mm; display: flex; flex-direction: column; justify-content: center; padding: 0 0 20mm 0; break-after: page; }
    .cover-accent { height: 8px; background: ${accent}; border-radius: 4px; margin-bottom: 32px; }
    .cover-label { font-size: 9pt; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #64748b; margin-bottom: 12px; }
    .cover-title { font-size: 28pt; font-weight: 800; color: #0f172a; line-height: 1.15; margin-bottom: 8px; }
    .cover-sub { font-size: 13pt; color: #64748b; margin-bottom: 32px; }
    .cover-meta { display: flex; gap: 32px; flex-wrap: wrap; }
    .cover-meta-item { display: flex; flex-direction: column; gap: 2px; }
    .cover-meta-label { font-size: 8pt; text-transform: uppercase; letter-spacing: .08em; color: #94a3b8; }
    .cover-meta-value { font-size: 11pt; font-weight: 600; color: #1e293b; }
    .cover-completion { margin-top: 36px; }
    .progress-bar-bg { height: 10px; background: #e2e8f0; border-radius: 99px; overflow: hidden; margin-top: 8px; }
    .progress-bar-fill { height: 100%; background: ${accent}; border-radius: 99px; width: ${pct}%; }
    .progress-label { font-size: 9pt; color: #64748b; margin-top: 4px; }

    /* ── Section ── */
    .section { break-inside: avoid-page; margin-bottom: 20px; }
    .section-header { display: flex; align-items: center; gap: 8px; border-bottom: 2px solid ${accent}; padding-bottom: 6px; margin-bottom: 12px; }
    .section-icon { width: 20px; height: 20px; background: ${accent}; border-radius: 4px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .section-title { font-size: 12pt; font-weight: 700; color: #0f172a; letter-spacing: -.01em; }
    .section-count { margin-left: auto; font-size: 8pt; color: #94a3b8; font-weight: 500; }

    /* ── Stat grid ── */
    .stat-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 20px; }
    .stat-card { padding: 12px 14px; border-radius: 8px; border: 1px solid #e2e8f0; }
    .stat-value { font-size: 22pt; font-weight: 800; line-height: 1; }
    .stat-label { font-size: 8pt; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: #94a3b8; margin-top: 4px; }
    .stat-sub { font-size: 8pt; color: #94a3b8; margin-top: 2px; }
    .stat-green { background: #f0fdf4; border-color: #bbf7d0; } .stat-green .stat-value { color: #16a34a; }
    .stat-blue  { background: #eff6ff; border-color: #bfdbfe; } .stat-blue  .stat-value { color: #2563eb; }
    .stat-amber { background: #fffbeb; border-color: #fde68a; } .stat-amber .stat-value { color: #d97706; }
    .stat-red   { background: #fef2f2; border-color: #fecaca; } .stat-red   .stat-value { color: #dc2626; }
    .stat-slate { background: #f8fafc; border-color: #e2e8f0; } .stat-slate .stat-value { color: #475569; }
    .stat-indigo{ background: #eef2ff; border-color: #c7d2fe; } .stat-indigo.stat-value { color: #4f46e5; }

    /* ── Table ── */
    table { width: 100%; border-collapse: collapse; font-size: 9pt; }
    th { background: #f8fafc; text-align: left; padding: 7px 10px; font-size: 8pt; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #64748b; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
    td { padding: 7px 10px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
    tr:last-child td { border-bottom: none; }
    tr:nth-child(even) td { background: #fafafa; }
    .col-no { width: 72px; font-family: monospace; font-size: 8.5pt; font-weight: 700; color: #0f172a; }
    .col-status { width: 110px; }
    .col-value { width: 100px; text-align: right; font-variant-numeric: tabular-nums; }
    .col-date { width: 90px; white-space: nowrap; }
    .title-cell { font-weight: 600; color: #0f172a; }
    .sub-cell { font-size: 8pt; color: #64748b; margin-top: 1px; }
    .empty-row td { text-align: center; color: #94a3b8; font-style: italic; padding: 16px; }

    /* ── Badges ── */
    .badge { display: inline-block; padding: 2px 8px; border-radius: 99px; font-size: 7.5pt; font-weight: 700; letter-spacing: .03em; text-transform: capitalize; white-space: nowrap; }
    .badge-green  { background: #dcfce7; color: #166534; }
    .badge-blue   { background: #dbeafe; color: #1d4ed8; }
    .badge-yellow { background: #fef9c3; color: #854d0e; }
    .badge-red    { background: #fee2e2; color: #991b1b; }
    .badge-neutral{ background: #f1f5f9; color: #475569; }

    /* ── Recommendation cards ── */
    .rec-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .rec-card { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 8px; background: #fafafa; }
    .rec-dot { width: 10px; height: 10px; border-radius: 50%; margin-top: 3px; flex-shrink: 0; }
    .rec-title { font-weight: 700; font-size: 9.5pt; color: #0f172a; }
    .rec-body { font-size: 8.5pt; color: #64748b; margin-top: 2px; }

    /* ── Notes ── */
    .note-card { padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 6px; margin-bottom: 8px; break-inside: avoid; }
    .note-title { font-weight: 700; font-size: 9.5pt; color: #0f172a; margin-bottom: 3px; }
    .note-body { font-size: 8.5pt; color: #475569; line-height: 1.5; }

    /* ── Event list ── */
    .event-item { display: flex; align-items: flex-start; gap: 12px; padding: 8px 0; border-bottom: 1px solid #f1f5f9; }
    .event-date-block { min-width: 52px; text-align: center; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 4px 6px; }
    .event-day { font-size: 14pt; font-weight: 800; color: ${accent}; line-height: 1; }
    .event-month { font-size: 7pt; text-transform: uppercase; letter-spacing: .08em; color: #94a3b8; }
    .event-title { font-weight: 600; font-size: 9.5pt; color: #0f172a; }
    .event-time { font-size: 8pt; color: #94a3b8; margin-top: 2px; }

    /* ── Info table ── */
    .info-table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
    .info-table td { padding: 6px 12px; border-bottom: 1px solid #f1f5f9; }
    .info-table td:first-child { font-weight: 600; color: #475569; width: 180px; }

    /* ── Footer ── */
    .footer { margin-top: 32px; padding-top: 12px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 8pt; color: #94a3b8; }

    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .cover { page-break-after: always; }
      .section { page-break-inside: avoid; }
    }
  `;

  // ── Sections ──────────────────────────────────────────────────────────────

  const coverHtml = `
    <div class="cover">
      <div class="cover-accent"></div>
      <div class="cover-label">Project Hand-Over Document</div>
      ${(project as any).projectNr ? `<div style="font-size:9pt;font-weight:600;color:#64748b;margin-bottom:4px;letter-spacing:.05em">${(project as any).projectNr}</div>` : ''}
      <div class="cover-title">${project.name}</div>
      <div class="cover-sub">${project.description || 'Complete transition briefing for incoming project owner'}</div>
      <table class="info-table" style="max-width:460px">
        ${(project as any).projectNr ? `<tr><td>Project No.</td><td style="font-weight:700">${(project as any).projectNr}</td></tr>` : ''}
        <tr><td>Status</td><td><span class="badge ${project.status === 'active' ? 'badge-green' : 'badge-neutral'}">${(project.status || 'active').toUpperCase()}</span></td></tr>
        <tr><td>Budget</td><td>${project.budget ? fmt(project.budget) : '—'}</td></tr>
        <tr><td>Start Date</td><td>${fmtDate(project.startDate)}</td></tr>
        <tr><td>End Date</td><td>${fmtDate(project.endDate)}</td></tr>
        <tr><td>Generated</td><td>${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}</td></tr>
      </table>
      <div class="cover-completion">
        <div style="font-size:9pt;font-weight:700;color:#64748b">OVERALL COMPLETION</div>
        <div style="font-size:26pt;font-weight:800;color:${accent};line-height:1.1">${pct}%</div>
        <div class="progress-bar-bg"><div class="progress-bar-fill"></div></div>
        <div class="progress-label">${taskDone} of ${taskTotal} tasks completed</div>
      </div>
    </div>
  `;

  // Stat summary strip
  const statsHtml = `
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
      <div class="stat-card stat-red">
        <div class="stat-value">${taskBlocked}</div>
        <div class="stat-label">Blocked</div>
        <div class="stat-sub">Needs attention</div>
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
  `;

  // Open task list
  const taskRows = openTaskList.length === 0
    ? `<tr class="empty-row"><td colspan="4">All tasks are completed.</td></tr>`
    : openTaskList.map((t) => `
        <tr>
          <td class="col-status">${statusBadge(t.status, { done:'badge-green', in_progress:'badge-blue', 'in-progress':'badge-blue', review:'badge-yellow', blocked:'badge-red', todo:'badge-neutral' })}</td>
          <td><div class="title-cell">${t.title}</div></td>
          <td style="${PRIORITY_STYLE[t.priority || 'medium'] || ''}">${t.priority || '—'}</td>
          <td class="col-date">${fmtDate(t.dueDate)}</td>
        </tr>`).join('');

  const tasksHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Open Tasks</div>
        <span class="section-count">${openTaskList.length} shown${openTaskList.length === 20 ? ' (top 20)' : ''}</span>
      </div>
      <table>
        <thead><tr><th class="col-status">Status</th><th>Title</th><th style="width:70px">Priority</th><th class="col-date">Due</th></tr></thead>
        <tbody>${taskRows}</tbody>
      </table>
    </div>
  `;

  // RFI section
  const rfiRows = (rfis || []).length === 0
    ? `<tr class="empty-row"><td colspan="6">No RFIs recorded for this project.</td></tr>`
    : (rfis || []).map((r) => `
        <tr>
          <td class="col-no">${r.rfiNo || r.id.slice(0, 6)}</td>
          <td><div class="title-cell">${r.subject || '—'}</div><div class="sub-cell">${r.raisedBy || ''}</div></td>
          <td class="col-status">${statusBadge(r.status, RFI_STATUS)}</td>
          <td style="${PRIORITY_STYLE[r.priority || 'medium'] || ''}">${r.priority || '—'}</td>
          <td class="col-date${r.responseDue && r.responseDue < now && !['answered','closed'].includes(r.status) ? '" style="color:#dc2626;font-weight:700' : ''}">${fmtDate(r.responseDue)}</td>
          <td>${r.costImpact ? '<span class="badge badge-red">Cost Impact</span>' : ''}</td>
        </tr>`).join('');

  const rfiHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">RFI Register</div>
        <span class="section-count">${(rfis || []).length} total · ${openRfis.length} open · ${overdueRfis.length} overdue</span>
      </div>
      <table>
        <thead><tr><th>RFI No.</th><th>Subject</th><th class="col-status">Status</th><th style="width:70px">Priority</th><th class="col-date">Due</th><th style="width:90px">Impact</th></tr></thead>
        <tbody>${rfiRows}</tbody>
      </table>
    </div>
  `;

  // Change Order section
  const coRows = (changeOrders || []).length === 0
    ? `<tr class="empty-row"><td colspan="5">No change orders recorded for this project.</td></tr>`
    : (changeOrders || []).map((c) => `
        <tr>
          <td class="col-no">${c.coNo || c.id.slice(0, 6)}</td>
          <td><div class="title-cell">${c.title || '—'}</div><div class="sub-cell">${c.requestedBy || ''}</div></td>
          <td class="col-status">${statusBadge(c.status, CO_STATUS)}</td>
          <td class="col-value">${c.value ? fmt(c.value) : '—'}</td>
          <td class="col-date">${fmtDate(c.dateSubmitted)}</td>
        </tr>`).join('');

  const coHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Change Orders</div>
        <span class="section-count">${(changeOrders || []).length} total · Approved ${fmt(totalApprovedValue)} · Pending ${fmt(totalPendingValue)}</span>
      </div>
      <table>
        <thead><tr><th>CO No.</th><th>Title</th><th class="col-status">Status</th><th class="col-value">Value</th><th class="col-date">Submitted</th></tr></thead>
        <tbody>${coRows}</tbody>
      </table>
    </div>
  `;

  // Transmittals section
  const txRows = (transmittals || []).length === 0
    ? `<tr class="empty-row"><td colspan="4">No transmittals recorded for this project.</td></tr>`
    : (transmittals || []).map((t: any) => `
        <tr>
          <td class="col-no">${t.refNo || t.id?.slice(0, 6) || '—'}</td>
          <td><div class="title-cell">${t.title || '—'}</div><div class="sub-cell">${t.sentTo || ''}</div></td>
          <td class="col-status">${statusBadge(t.status || 'draft', TX_STATUS)}</td>
          <td class="col-date">${fmtDate(t.sentDate)}</td>
        </tr>`).join('');

  const txHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Transmittal Register</div>
        <span class="section-count">${(transmittals || []).length} total · ${txApproved} approved · ${txUnderReview} under review</span>
      </div>
      <table>
        <thead><tr><th>Ref No.</th><th>Title / Sent To</th><th class="col-status">Status</th><th class="col-date">Date Sent</th></tr></thead>
        <tbody>${txRows}</tbody>
      </table>
    </div>
  `;

  // Risk Register section
  const riskLevelLabel = (score: number) => score >= 15 ? 'Critical' : score >= 9 ? 'High' : score >= 4 ? 'Medium' : 'Low';
  const riskLevelColor = (score: number) => score >= 15 ? '#dc2626' : score >= 9 ? '#ea580c' : score >= 4 ? '#ca8a04' : '#16a34a';
  const riskRows = (risks || []).length === 0
    ? `<tr class="empty-row"><td colspan="6">No risks logged for this project.</td></tr>`
    : (risks || []).map((r) => `
        <tr>
          <td style="font-weight:700;color:${riskLevelColor(r.riskScore)}">${riskLevelLabel(r.riskScore)}</td>
          <td><div class="title-cell">${r.title}</div>${r.owner ? `<div class="sub-cell">Owner: ${r.owner}</div>` : ''}</td>
          <td>${r.category}</td>
          <td style="text-align:center">${r.likelihood} × ${r.impact}</td>
          <td style="text-align:center;font-weight:700;color:${riskLevelColor(r.riskScore)}">${r.riskScore}</td>
          <td class="col-status">${statusBadge(r.status, { open: 'badge-yellow', mitigated: 'badge-blue', closed: 'badge-green', accepted: 'badge-neutral' })}</td>
        </tr>
        ${r.mitigation ? `<tr><td></td><td colspan="5" style="font-size:8pt;color:#64748b;padding-top:0;padding-bottom:6px"><em>Mitigation:</em> ${r.mitigation}</td></tr>` : ''}`).join('');

  const riskHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Risk Register</div>
        <span class="section-count">${(risks || []).length} total · ${openRiskList.length} open · ${criticalRisks.length} critical</span>
      </div>
      <table>
        <thead><tr><th style="width:70px">Level</th><th>Title / Owner</th><th style="width:80px">Category</th><th style="width:80px;text-align:center">L × I</th><th style="width:60px;text-align:center">Score</th><th class="col-status">Status</th></tr></thead>
        <tbody>${riskRows}</tbody>
      </table>
    </div>
  `;

  // Submittal Register section
  const SUBMITTAL_TYPE_LABELS: Record<string, string> = {
    shop_drawing: 'Shop Drawing', product_data: 'Product Data', sample: 'Sample',
    calculation: 'Calculation', report: 'Report', other: 'Other',
  };
  const SUBMITTAL_STATUS: Record<string, string> = {
    draft: 'badge-neutral', submitted: 'badge-blue', under_review: 'badge-yellow',
    approved: 'badge-green', approved_as_noted: 'badge-blue', rejected: 'badge-red', resubmit: 'badge-red',
  };
  const SUBMITTAL_STATUS_LABELS: Record<string, string> = {
    draft: 'Draft', submitted: 'Submitted', under_review: 'Under Review',
    approved: 'Approved', approved_as_noted: 'Appr. as Noted', rejected: 'Rejected', resubmit: 'Resubmit',
  };
  const submittalRows = (submittals || []).length === 0
    ? `<tr class="empty-row"><td colspan="5">No submittals recorded for this project.</td></tr>`
    : (submittals || []).map((s) => {
        const isOverdue = s.dueDate && s.dueDate < now && !['approved', 'approved_as_noted', 'rejected'].includes(s.status);
        return `<tr>
          <td class="col-no">${s.submittalNumber ? `#${s.submittalNumber}` : s.id.slice(0, 6)} ${s.revision ? `Rev ${s.revision}` : ''}</td>
          <td><div class="title-cell">${s.title}</div><div class="sub-cell">${s.submittedBy || ''}${s.submittedTo ? ` → ${s.submittedTo}` : ''}</div></td>
          <td>${SUBMITTAL_TYPE_LABELS[s.submittalType] || s.submittalType}</td>
          <td class="col-status">${statusBadge(s.status, SUBMITTAL_STATUS).replace(s.status.replace(/_/g, ' '), SUBMITTAL_STATUS_LABELS[s.status] || s.status)}</td>
          <td class="col-date${isOverdue ? '" style="color:#dc2626;font-weight:700' : ''}">${fmtDate(s.dueDate)}</td>
        </tr>`;
      }).join('');

  const submittalHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Submittal Register</div>
        <span class="section-count">${(submittals || []).length} total · ${pendingSubmittals.length} pending · ${overdueSubmittals.length} overdue</span>
      </div>
      <table>
        <thead><tr><th>No. / Rev</th><th>Title / From → To</th><th style="width:90px">Type</th><th class="col-status">Status</th><th class="col-date">Due Date</th></tr></thead>
        <tbody>${submittalRows}</tbody>
      </table>
    </div>
  `;

  // Events section
  const eventsHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Upcoming Events &amp; Milestones</div>
        <span class="section-count">Next 30 days</span>
      </div>
      ${upcomingEvents.length === 0
        ? '<p style="color:#94a3b8;font-style:italic;font-size:9pt">No upcoming events scheduled.</p>'
        : upcomingEvents.map((e) => {
          const d = new Date(e.startDate);
          return `<div class="event-item">
            <div class="event-date-block">
              <div class="event-day">${d.getDate()}</div>
              <div class="event-month">${d.toLocaleString('en', { month: 'short' })}</div>
            </div>
            <div>
              <div class="event-title">${e.title}</div>
              <div class="event-time">${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
            </div>
          </div>`;
        }).join('')}
    </div>
  `;

  // Notes section
  const notesHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Key Notes &amp; Decisions</div>
        <span class="section-count">${Math.min(notes.length, 8)} of ${notes.length}</span>
      </div>
      ${notes.length === 0
        ? '<p style="color:#94a3b8;font-style:italic;font-size:9pt">No notes recorded for this project.</p>'
        : notes.slice(0, 8).map((n) => `
          <div class="note-card">
            <div class="note-title">${n.title}</div>
            <div class="note-body">${(n.content || '').substring(0, 300)}${(n.content || '').length > 300 ? '…' : ''}</div>
          </div>`).join('')}
    </div>
  `;

  // Recommendations
  const recs = [
    { color: '#dc2626', title: `${taskBlocked} Blocked task${taskBlocked !== 1 ? 's' : ''}`, body: 'Identify root causes and unblock immediately — these are stalling progress.' },
    { color: '#2563eb', title: `${openRfis.length} Open RFI${openRfis.length !== 1 ? 's' : ''}`, body: overdueRfis.length > 0 ? `${overdueRfis.length} are already overdue. Respond or delegate within 48 hours.` : 'Monitor response deadlines and follow up with the issuing party.' },
    { color: '#d97706', title: `${pendingCos.length} Pending CO${pendingCos.length !== 1 ? 's' : ''}`, body: `${fmt(totalPendingValue)} in change orders awaiting approval. Review scope and authorise or reject.` },
    { color: '#ef4444', title: `${criticalRisks.length} Critical Risk${criticalRisks.length !== 1 ? 's' : ''}`, body: criticalRisks.length > 0 ? `Risk score ≥15. Immediate mitigation required — these have the highest potential impact.` : `${openRiskList.length} open risks identified. Review register and ensure mitigations are in place.` },
    { color: '#f59e0b', title: `${overdueSubmittals.length} Overdue Submittal${overdueSubmittals.length !== 1 ? 's' : ''}`, body: overdueSubmittals.length > 0 ? `${overdueSubmittals.length} submittals are past their due date. Chase reviewers for feedback immediately.` : `${pendingSubmittals.length} submittals pending review. Monitor due dates closely.` },
    { color: '#7c3aed', title: `${txUnderReview} Transmittal${txUnderReview !== 1 ? 's' : ''} under review`, body: 'Follow up with recipients for approval or feedback on outstanding transmittals.' },
    { color: '#16a34a', title: 'Review the schedule', body: `${upcomingEvents.length} upcoming events. Confirm attendance and ownership of each milestone.` },
    { color: '#0891b2', title: 'Read key notes', body: `${notes.length} project notes contain decisions and context that aren't visible in task lists.` },
  ];

  const recsHtml = `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Recommendations for Incoming Owner</div>
      </div>
      <div class="rec-grid">
        ${recs.map((r) => `
          <div class="rec-card">
            <div class="rec-dot" style="background:${r.color}"></div>
            <div>
              <div class="rec-title">${r.title}</div>
              <div class="rec-body">${r.body}</div>
            </div>
          </div>`).join('')}
      </div>
    </div>
  `;

  // ── Discipline Hours section ───────────────────────────────────────────────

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
      <td style="color:#475569;font-weight:700">${d.nr || '—'}</td>
      <td style="font-weight:600">${d.name}</td>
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

  const disciplineHtml = (disciplines || []).length === 0 ? '' : `
    <div class="section">
      <div class="section-header">
        <div class="section-title">Tímayfirlit — Hours &amp; Progress</div>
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
        <tbody>${discRows || '<tr><td colspan="8" style="text-align:center;color:#94a3b8;font-style:italic">No discipline data.</td></tr>'}
        <tr style="font-weight:700;background:#f8fafc;border-top:2px solid #e2e8f0;break-before:avoid;page-break-before:avoid">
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
      <span>${project.name} — Project Hand-Over Document</span>
      <span>Generated ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })} · GunnarsNotebook</span>
    </div>
  `;

  // ── Assemble & print ───────────────────────────────────────────────────────

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${project.name} — Hand-Over</title>
<style>${css}</style>
</head>
<body>
  ${coverHtml}
  ${statsHtml}
  ${disciplineHtml}
  ${tasksHtml}
  ${rfiHtml}
  ${coHtml}
  ${txHtml}
  ${riskHtml}
  ${submittalHtml}
  ${eventsHtml}
  ${notesHtml}
  ${recsHtml}
  ${footerHtml}
</body>
</html>`;

  onProgress?.('Opening print dialog…');

  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:297mm;height:210mm;opacity:0;border:0;pointer-events:none;z-index:-1';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
  if (!doc) { document.body.removeChild(iframe); throw new Error('Could not open print frame.'); }
  doc.open(); doc.write(html); doc.close();
  setTimeout(() => {
    try { iframe.contentWindow?.print(); } catch { /* ignore */ }
    setTimeout(() => { try { document.body.removeChild(iframe); } catch { /* ignore */ } }, 3000);
  }, 400);

  onProgress?.('Complete!');
}
