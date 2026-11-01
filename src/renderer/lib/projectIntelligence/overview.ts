/**
 * B2 — the deterministic project roll-up.
 *
 * PURE. No IPC, no model, no `Date.now()`: the clock and the review baseline
 * are inputs. Given the same rows it produces the same overview, which is what
 * makes the synthetic ground-truth manifest meaningful.
 *
 * WHAT IT WILL NOT DO
 *
 *   • It will not compute project completion. The registers do not carry a
 *     canonical completion measure, and a percentage built from the subset that
 *     happens to have dates is a lie with a decimal point.
 *   • It will not fill an unknown with zero. A register that could not be read
 *     is reported as failed; a record with no due date is counted as missing a
 *     date, not as not-overdue-because-there-is-nothing.
 *   • It will not decide that a meeting-minutes item was completed. The minutes
 *     do not track completion, so a past required date is surfaced as an
 *     untracked commitment, explicitly labelled.
 *   • It will not read across projects. Every project-scoped row is checked
 *     against the resolved project id; a foreign row is dropped and counted,
 *     and its label never enters the output.
 *   • `nextLook` is an APPLICATION RULE (a computed suggestion list). It is
 *     separate from the factual sections and is not a change to any row.
 */

import { DELIVERABLE_STATUSES } from '@/shared/types';
import {
  TASK_STATUSES,
  isCompletedTask,
  isOpenTask,
  isOverdueTask,
  isTerminalStatus,
} from '../taskStatus';
import {
  RISK_STATUSES,
  isOpenRisk,
  riskLevel,
  riskScoreOf,
} from '../riskStatus';
import {
  RFI_STATUSES,
  isAwaitingResponse,
  isOpenRfi,
  isOverdueRfi,
} from '../rfiStatus';
import {
  CHANGE_ORDER_STATUSES,
  PROJECT_STATUSES,
  isPendingChangeOrder,
  isOpenDeliverable,
  isOverdueDeliverable,
} from '../registerStatus';
import {
  INTERFACE_STATUSES,
  MILESTONE_STATUSES,
} from '../coordination/types';
import { hasUnknownLifecycle, isTerminalProjectStatus, lifecycleOf } from '../projectLifecycle';
import { isPastDeadline } from '../dateOnly';
import { getProjectProfile } from '../projectProfile';
import { parseIsoDay } from '../calendarSense';
import { topologicalOrder, type SchedulableTask } from '../scheduling';
import { dt } from '../deterministicText';
import type { OutputLanguage } from '../outputLanguage';
import type {
  BlockedTaskItem,
  ChangeItem,
  ChangeSummary,
  DataWarning,
  DecisionItem,
  EvidenceRef,
  MilestoneItem,
  NextLookItem,
  OverviewChangeOrder,
  OverviewCoordinationInterface,
  OverviewCoordinationMilestone,
  OverviewDeliverable,
  OverviewEntityLink,
  OverviewItem,
  OverviewMeetingMinutes,
  OverviewRisk,
  OverviewRfi,
  OverviewSource,
  OverviewTask,
  PhaseRollup,
  ProjectOverview,
  ProjectOverviewInput,
  ReviewMark,
  RiskItem,
  SourceCoverage,
} from './types';

const DAY_MS = 86_400_000;
const MAX_WARNINGS = 60;
const MAX_PHASE_EVIDENCE = 20;
const MAX_CHANGE_ITEMS = 40;

/** Human wording for a source in a failure/foreign-row sentence. */
const SOURCE_LABEL: Record<OverviewSource, string> = {
  project: 'project',
  tasks: 'tasks',
  deliverables: 'deliverables',
  risks: 'risk',
  rfis: 'RFI',
  change_orders: 'change-order',
  meeting_minutes: 'meeting-minutes',
  coordination_milestones: 'coordination-gate',
  coordination_interfaces: 'coordination-interface',
  entity_links: 'entity-link',
};

/** Singular wording for a dropped row count. */
const ROW_LABEL: Record<OverviewSource, string> = {
  project: 'project',
  tasks: 'task',
  deliverables: 'deliverable',
  risks: 'risk',
  rfis: 'RFI',
  change_orders: 'change order',
  meeting_minutes: 'meeting-minutes',
  coordination_milestones: 'coordination gate',
  coordination_interfaces: 'coordination interface',
  entity_links: 'entity link',
};

/** Icelandic register names used in a failure/foreign-row sentence. */
const SOURCE_LABEL_IS: Record<OverviewSource, string> = {
  project: 'Verkefni',
  tasks: 'Verkþættir',
  deliverables: 'Afurðir',
  risks: 'Áhætta',
  rfis: 'Upplýsingabeiðnir',
  change_orders: 'Breytingaskrá',
  meeting_minutes: 'Fundargerðir',
  coordination_milestones: 'Samræmingarhlið',
  coordination_interfaces: 'Samræmingartenglar',
  entity_links: 'Tenglar',
};

function sourceLabelFor(language: OutputLanguage, source: OverviewSource): string {
  return language === 'en' ? SOURCE_LABEL[source] : SOURCE_LABEL_IS[source];
}

function rowLabelFor(language: OutputLanguage, source: OverviewSource): string {
  return language === 'en' ? ROW_LABEL[source] : SOURCE_LABEL_IS[source];
}

/** The display word for an application risk band (the value itself is canonical). */
function riskLevelWord(language: OutputLanguage, level: string): string {
  if (language === 'en') return level;
  const key: Record<string, string> = {
    critical: 'riskLevelCritical',
    high: 'riskLevelHigh',
    medium: 'riskLevelMedium',
    low: 'riskLevelLow',
  };
  return key[level] ? dt(language, key[level]) : level;
}

// ── Safe row readers ─────────────────────────────────────────────────────────

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function statusOf(row: { status?: unknown }): string {
  return text(row.status).toLowerCase();
}

function cmpText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Due date first (earliest), then a stable text tie-break. */
function compareByDueThenId(
  a: { dueAt: number | null; id: string; label: string },
  b: { dueAt: number | null; id: string; label: string }
): number {
  if (a.dueAt !== b.dueAt) {
    if (a.dueAt === null) return 1;
    if (b.dueAt === null) return -1;
    return a.dueAt - b.dueAt;
  }
  const byLabel = cmpText(a.label.toLowerCase(), b.label.toLowerCase());
  return byLabel !== 0 ? byLabel : cmpText(a.id, b.id);
}

function taskLabel(task: OverviewTask): string {
  return text(task.title) || '(untitled task)';
}

function deliverableLabel(deliverable: OverviewDeliverable): string {
  const code = text(deliverable.code);
  const title = text(deliverable.title) || '(untitled deliverable)';
  return code ? `${code} — ${title}` : title;
}

function riskLabel(risk: OverviewRisk): string {
  return text(risk.title) || '(untitled risk)';
}

function rfiLabel(rfi: OverviewRfi): string {
  const no = text(rfi.rfiNo);
  const subject = text(rfi.subject) || '(untitled RFI)';
  return no ? `${no} — ${subject}` : subject;
}

function coLabel(co: OverviewChangeOrder): string {
  const no = text(co.coNumber);
  const title = text(co.title) || '(untitled change order)';
  return no ? `${no} — ${title}` : title;
}

function milestoneLabel(milestone: OverviewCoordinationMilestone): string {
  return text(milestone.name) || '(unnamed coordination gate)';
}

function interfaceLabel(iface: OverviewCoordinationInterface): string {
  const provider = text(iface.providerLabel);
  const consumer = text(iface.consumerLabel);
  const title = text(iface.title) || '(untitled handoff)';
  if (provider || consumer) return `${provider || '?'} → ${consumer || '?'}: ${title}`;
  return title;
}

function meetingLabel(minutes: OverviewMeetingMinutes): string {
  return (
    text(minutes.title) ||
    text(minutes.meetingTitle) ||
    (text(minutes.meetingNo) ? `Meeting ${text(minutes.meetingNo)}` : '(untitled minutes)')
  );
}

function evidenceOf(
  source: EvidenceRef['source'],
  id: string,
  label: string
): EvidenceRef {
  return { source, id, label };
}

function inProject(row: { projectId?: unknown }, projectId: string): boolean {
  return text(row.projectId) === projectId;
}

/** The stable review position of a row: max(updatedAt, createdAt), plus its id. */
function markOf(row: { id?: unknown; updatedAt?: unknown; createdAt?: unknown }): ReviewMark | null {
  const at = Math.max(num(row.updatedAt) ?? 0, num(row.createdAt) ?? 0);
  const id = text(row.id);
  if (at <= 0 || !id) return null;
  return { at, id };
}

function laterMark(a: ReviewMark | null, b: ReviewMark | null): ReviewMark | null {
  if (!a) return b;
  if (!b) return a;
  if (b.at !== a.at) return b.at > a.at ? b : a;
  return cmpText(b.id, a.id) > 0 ? b : a;
}

function afterMark(item: ReviewMark, mark: ReviewMark): boolean {
  if (item.at !== mark.at) return item.at > mark.at;
  return cmpText(item.id, mark.id) > 0;
}

function endOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

// ── Status vocabularies ──────────────────────────────────────────────────────

const TASK_STATUS_SET = new Set<string>(TASK_STATUSES);
const DELIVERABLE_STATUS_SET = new Set<string>(DELIVERABLE_STATUSES);
const RISK_STATUS_SET = new Set<string>(RISK_STATUSES);
const RFI_STATUS_SET = new Set<string>(RFI_STATUSES);
const CO_STATUS_SET = new Set<string>(CHANGE_ORDER_STATUSES);
const MILESTONE_STATUS_SET = new Set<string>(MILESTONE_STATUSES);
const INTERFACE_STATUS_SET = new Set<string>(INTERFACE_STATUSES);
const PROJECT_STATUS_SET = new Set<string>(PROJECT_STATUSES);

const MILESTONE_TERMINAL = new Set(['passed', 'closed']);

/** Deterministic, human-sensible order for a blocked task's reasons. */
const BLOCK_REASON_RANK: Record<
  BlockedTaskItem['blockedBy'][number]['kind'],
  number
> = {
  task: 0,
  change_order: 1,
  rfi: 2,
  risk: 3,
  coordination_interface: 4,
};

function isCompletedDeliverable(status: string): boolean {
  return status === 'delivered' || status === 'approved';
}

function isTerminalMilestoneStatus(status: string): boolean {
  return MILESTONE_TERMINAL.has(status);
}

function isTerminalInterfaceStatus(status: string): boolean {
  return status === 'accepted';
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v));
    } catch {
      // A malformed tags/dependencies cell is not a crash; it contributes no
      // tags and is surfaced as a dependency warning where it matters.
    }
  }
  return [];
}

// ── Builder ──────────────────────────────────────────────────────────────────

export function buildProjectOverview(
  input: ProjectOverviewInput,
  language: OutputLanguage = 'en'
): ProjectOverview {
  const {
    project,
    now,
    baseline,
    sourceFailures = [],
    entityLinks = [],
  } = input;
  /** Application-authored text in the reply language (see outputLanguage.ts). */
  const L = (key: string, vars?: Record<string, unknown>): string => dt(language, key, vars);
  const projectId = text(project.id);
  if (!projectId) throw new Error('A project id is required to build a project overview.');

  const warnings: DataWarning[] = [];
  const unknowns: string[] = [];
  const coverage: SourceCoverage = {
    read: [],
    failed: [...sourceFailures],
    foreignRowsDropped: {},
  };

  let warningsTruncated = false;
  const addWarning = (
    code: string,
    severity: DataWarning['severity'],
    message: string,
    evidence: EvidenceRef[] = []
  ): void => {
    if (warnings.length >= MAX_WARNINGS) {
      warningsTruncated = true;
      return;
    }
    warnings.push({ code, severity, message, evidence });
  };

  const failedSourceSet = new Set(sourceFailures.map((f) => f.source));

  /** Filter a project-scoped row set, counting anything foreign. */
  function scopeRows<T extends { projectId?: unknown; id?: unknown }>(
    source: OverviewSource,
    rows: T[]
  ): T[] {
    const kept: T[] = [];
    let foreign = 0;
    for (const row of rows) {
      if (inProject(row, projectId)) kept.push(row);
      else foreign++;
    }
    if (!failedSourceSet.has(source)) coverage.read.push(source);
    if (foreign > 0) {
      coverage.foreignRowsDropped[source] = foreign;
      // Deliberately no id or label from the foreign rows: a leakage warning
      // must not itself leak another project's records.
      addWarning(
        'foreign_rows_dropped',
        'warning',
        L('warnForeignRows', { n: foreign, source: rowLabelFor(language, source) }),
        []
      );
    }
    return kept;
  }

  // ── Project ────────────────────────────────────────────────────────────────
  coverage.read.push('project');
  const projectStatus = statusOf(project);
  const projectStatusKnown = PROJECT_STATUS_SET.has(projectStatus);
  const lifecycle = lifecycleOf(project);
  const lifecycleKnown = !hasUnknownLifecycle(project);
  const profile = getProjectProfile(project);
  const startDate = num(project.startDate);
  const endDate = num(project.endDate);
  const reviewMarks: ReviewMark[] = [];
  const projectMark = markOf(project as any);
  if (projectMark) reviewMarks.push(projectMark);

  if (!projectStatus) {
    unknowns.push(L('unknownProjectStatusMissing'));
  } else if (!projectStatusKnown) {
    addWarning(
      'project_status_unrecognised',
      'conflict',
      L('warnProjectStatusUnrecognised', { status: projectStatus }),
      []
    );
  }
  if (!endDate) unknowns.push(L('unknownProjectEndMissing'));

  // ── Scoped rows ────────────────────────────────────────────────────────────
  const tasks = scopeRows('tasks', input.tasks);
  const deliverables = scopeRows('deliverables', input.deliverables);
  const risks = scopeRows('risks', input.risks);
  const rfis = scopeRows('rfis', input.rfis);
  const changeOrders = scopeRows('change_orders', input.changeOrders);
  const meetingMinutes = scopeRows('meeting_minutes', input.meetingMinutes);
  const coordinationMilestones = scopeRows(
    'coordination_milestones',
    input.coordinationMilestones
  );
  const coordinationInterfaces = scopeRows(
    'coordination_interfaces',
    input.coordinationInterfaces
  );

  for (const rows of [
    tasks,
    deliverables,
    risks,
    rfis,
    changeOrders,
    meetingMinutes,
    coordinationMilestones,
    coordinationInterfaces,
  ]) {
    for (const row of rows as Array<{ id?: unknown; updatedAt?: unknown; createdAt?: unknown }>) {
      const mark = markOf(row);
      if (mark) reviewMarks.push(mark);
    }
  }

  // Entity links have an OPTIONAL project id. A null-project link is kept only
  // when BOTH endpoints are rows of this project; a link carrying another
  // project's id is dropped outright.
  const knownIds = new Set<string>(
    [
      ...tasks,
      ...deliverables,
      ...risks,
      ...rfis,
      ...changeOrders,
      ...meetingMinutes,
      ...coordinationMilestones,
      ...coordinationInterfaces,
    ].map((row) => text((row as { id?: unknown }).id))
  );
  const links: OverviewEntityLink[] = [];
  let foreignLinks = 0;
  for (const link of entityLinks) {
    const linkProject = text(link.projectId);
    if (linkProject && linkProject !== projectId) {
      foreignLinks++;
      continue;
    }
    if (!linkProject) {
      const fromKnown = knownIds.has(text(link.fromId));
      const toKnown = knownIds.has(text(link.toId));
      if (!fromKnown || !toKnown) continue;
    }
    links.push(link);
  }
  if (!failedSourceSet.has('entity_links')) coverage.read.push('entity_links');
  if (foreignLinks > 0) {
    coverage.foreignRowsDropped.entity_links = foreignLinks;
    addWarning(
      'foreign_rows_dropped',
      'warning',
      L('warnForeignRows', { n: foreignLinks, source: rowLabelFor(language, 'entity_links') }),
      []
    );
  }

  // ── Tasks ──────────────────────────────────────────────────────────────────
  const taskById = new Map(tasks.map((t) => [text(t.id), t]));
  const taskCounts = {
    total: tasks.length,
    open: 0,
    completed: 0,
    archived: 0,
    overdue: 0,
    explicitBlocked: 0,
    dependencyBlocked: 0,
    blocked: 0,
    missingDueDate: 0,
    missingAssignee: 0,
    unrecognisedStatus: 0,
  };
  const taskEvidence = new Map<string, EvidenceRef>();
  const taskItems: OverviewItem[] = [];
  const overdueTasks: OverviewItem[] = [];
  const dependencyReasons = new Map<string, BlockedTaskItem['blockedBy']>();
  const missingDependencyTaskIds = new Set<string>();
  const explicitBlockedTasks = new Set<string>();

  for (const task of tasks) {
    const id = text(task.id);
    const status = statusOf(task);
    const label = taskLabel(task);
    const item: OverviewItem = {
      id,
      source: 'tasks',
      label,
      status: status || null,
      dueAt: num(task.dueDate),
      overdue: isOverdueTask(task, now),
      evidence: evidenceOf('tasks', id, label),
      ownerField: 'assignee',
      owner: text(task.assignee) || null,
    };
    taskEvidence.set(id, item.evidence);
    taskItems.push(item);

    if (status && !TASK_STATUS_SET.has(status)) {
      taskCounts.unrecognisedStatus++;
      addWarning(
        'task_status_unrecognised',
        'conflict',
        L('warnTaskStatusUnrecognised', { label, status }),
        [item.evidence]
      );
    }
    if (isOpenTask(task)) {
      taskCounts.open++;
      if (!item.dueAt) taskCounts.missingDueDate++;
      if (!text(task.assignee)) taskCounts.missingAssignee++;
      if (status === 'blocked') {
        taskCounts.explicitBlocked++;
        explicitBlockedTasks.add(id);
      }
      if (item.overdue) {
        taskCounts.overdue++;
        overdueTasks.push(item);
      }
    } else if (isCompletedTask(task)) {
      taskCounts.completed++;
    } else if (status === 'archived') {
      taskCounts.archived++;
    }

    if (isCompletedTask(task) && !num(task.completedAt)) {
      addWarning(
        'task_completed_without_completed_at',
        'conflict',
        L('warnTaskDoneNoCompletion', { label }),
        [item.evidence]
      );
    }
    if (!isCompletedTask(task) && num(task.completedAt)) {
      addWarning(
        'task_completion_date_without_done',
        'conflict',
        L('warnTaskCompletionNotDone', { label, status: status || L('noStatus') }),
        [item.evidence]
      );
    }
    const start = num(task.startDate);
    if (start && item.dueAt && start > item.dueAt) {
      addWarning(
        'task_due_before_start',
        'conflict',
        L('warnTaskDueBeforeStart', { label }),
        [item.evidence]
      );
    }
  }

  // Dependency blocking. Only a predecessor that is still open blocks; a
  // dependency id that is not in this project is UNKNOWN, not "done".
  for (const task of tasks) {
    if (!isOpenTask(task)) continue;
    const id = text(task.id);
    const label = taskLabel(task);
    const reasons: BlockedTaskItem['blockedBy'] = [];
    for (const depId of stringArray(task.dependencies)) {
      if (!depId || depId === id) {
        if (depId === id) {
          addWarning(
            'task_dependency_self',
            'conflict',
            L('warnTaskDependencySelf', { label }),
            [taskEvidence.get(id)!]
          );
        }
        continue;
      }
      const dep = taskById.get(depId);
      if (!dep) {
        // A missing predecessor is UNKNOWN, not "finished". The task is
        // blocked on a dependency the project cannot show, and that is stated.
        missingDependencyTaskIds.add(id);
        addWarning(
          'task_dependency_missing',
          'conflict',
          L('warnTaskDependencyMissing', { label, depId }),
          [taskEvidence.get(id)!]
        );
        continue;
      }
      if (isTerminalStatus(statusOf(dep))) continue;
      const depLabel = taskLabel(dep);
      const depDue = num(dep.dueDate);
      reasons.push({
        id: depId,
        label: depLabel,
        kind: 'task',
        overdue: depDue !== null && isPastDeadline(depDue, now),
      });
    }
    if (reasons.length > 0) dependencyReasons.set(id, reasons);
  }
  taskCounts.dependencyBlocked = new Set([
    ...dependencyReasons.keys(),
    ...missingDependencyTaskIds,
  ]).size;

  // A cycle is refused by the scheduler; here it is a data conflict on the
  // roll-up. `topologicalOrder` ignores edges outside this project, so a
  // missing predecessor cannot fabricate a cycle.
  const schedulable: SchedulableTask[] = tasks.map((t) => ({
    id: text(t.id),
    title: taskLabel(t),
    startDate: num(t.startDate),
    dueDate: num(t.dueDate),
    dependencies: stringArray(t.dependencies),
    status: statusOf(t),
  }));
  const order = topologicalOrder(schedulable);
  if (order.kind === 'cycle') {
    addWarning(
      'task_dependency_cycle',
      'conflict',
      L('warnTaskDependencyCycle', { n: order.cycle.length }),
      order.cycle
        .map((id) => taskEvidence.get(id))
        .filter((e): e is EvidenceRef => Boolean(e))
    );
  }

  // Entity links can say a task is waiting on an open decision. Only explicit
  // blocking relations count; "affects" is impact, not a block.
  const BLOCKING_RELATIONS = new Set(['blocks', 'blocked_by', 'depends_on', 'waiting_on']);
  const interfaceById = new Map(coordinationInterfaces.map((i) => [text(i.id), i]));
  const linkReasons = new Map<string, BlockedTaskItem['blockedBy']>();
  for (const link of links) {
    const relation = text(link.relation).toLowerCase();
    if (!BLOCKING_RELATIONS.has(relation)) continue;
    const fromType = text(link.fromType).toLowerCase();
    const toType = text(link.toType).toLowerCase();
    const fromId = text(link.fromId);
    const toId = text(link.toId);
    const taskSide = fromType === 'task' ? fromId : toType === 'task' ? toId : '';
    const otherType = fromType === 'task' ? toType : fromType;
    const otherId = fromType === 'task' ? toId : fromId;
    if (!taskSide || !otherId) continue;
    // Only OPEN work can be blocked. A finished task linked to an open RFI is
    // history, not a blocked commitment.
    const taskRow = taskById.get(taskSide);
    if (!taskRow || !isOpenTask(taskRow)) continue;

    let reason: BlockedTaskItem['blockedBy'][number] | null = null;
    if (otherType === 'rfi') {
      const row = rfis.find((r) => text(r.id) === otherId);
      if (row && isOpenRfi(row)) {
        reason = {
          id: otherId,
          label: rfiLabel(row),
          kind: 'rfi',
          overdue: isOverdueRfi(row, now),
        };
      }
    } else if (otherType === 'risk') {
      const row = risks.find((r) => text(r.id) === otherId);
      if (row && isOpenRisk(row)) {
        const due = num(row.dueDate);
        reason = {
          id: otherId,
          label: riskLabel(row),
          kind: 'risk',
          overdue: due !== null && isPastDeadline(due, now),
        };
      }
    } else if (otherType === 'change_order' || otherType === 'co') {
      const row = changeOrders.find((r) => text(r.id) === otherId);
      if (row && isPendingChangeOrder(row)) {
        const due = num(row.dateRequired);
        reason = {
          id: otherId,
          label: coLabel(row),
          kind: 'change_order',
          overdue: due !== null && isPastDeadline(due, now),
        };
      }
    } else if (otherType === 'coordination_interface' || otherType === 'interface') {
      const row = interfaceById.get(otherId);
      if (row && !isTerminalInterfaceStatus(statusOf(row))) {
        const due = num(row.neededBy);
        reason = {
          id: otherId,
          label: interfaceLabel(row),
          kind: 'coordination_interface',
          overdue: due !== null && isPastDeadline(due, now),
        };
      }
    }
    if (!reason) continue;
    const list = linkReasons.get(taskSide) ?? [];
    if (!list.some((r) => r.kind === reason!.kind && r.id === reason!.id)) list.push(reason);
    linkReasons.set(taskSide, list);
  }

  const blockedIds = new Set<string>([
    ...dependencyReasons.keys(),
    ...missingDependencyTaskIds,
    ...explicitBlockedTasks,
    ...linkReasons.keys(),
  ]);
  const blockedTasks: BlockedTaskItem[] = taskItems
    .filter((item) => blockedIds.has(item.id))
    .map((item) => {
      const reasons = [
        ...(dependencyReasons.get(item.id) ?? []),
        ...(linkReasons.get(item.id) ?? []),
      ].sort((a, b) => {
        const byKind = BLOCK_REASON_RANK[a.kind] - BLOCK_REASON_RANK[b.kind];
        return byKind !== 0 ? byKind : cmpText(a.id, b.id);
      });
      const task = taskById.get(item.id);
      const missingDependencyIds = stringArray(task?.dependencies).filter(
        (depId) => depId && depId !== item.id && !taskById.has(depId)
      );
      const explicit = explicitBlockedTasks.has(item.id);
      return {
        ...item,
        source: 'tasks' as const,
        blockedBy: reasons,
        explicitBlockedStatus: explicit,
        unknownReason: reasons.length === 0 || missingDependencyIds.length > 0,
        missingDependencyIds,
      } as BlockedTaskItem;
    })
    .sort(compareByDueThenId);
  taskCounts.blocked = blockedTasks.length;

  // ── Deliverables ───────────────────────────────────────────────────────────
  const deliverableCounts = {
    total: deliverables.length,
    open: 0,
    delivered: 0,
    approved: 0,
    cancelled: 0,
    overdue: 0,
    missingDueDate: 0,
    missingPhase: 0,
    unrecognisedStatus: 0,
  };
  const deliverableEvidence = new Map<string, EvidenceRef>();
  const deliverableItems: OverviewItem[] = [];
  const overdueDeliverables: OverviewItem[] = [];
  for (const deliverable of deliverables) {
    const id = text(deliverable.id);
    const status = statusOf(deliverable);
    const label = deliverableLabel(deliverable);
    const item: OverviewItem = {
      id,
      source: 'deliverables',
      label,
      status: status || null,
      dueAt: num(deliverable.plannedDue),
      overdue: isOverdueDeliverable(deliverable, now),
      evidence: evidenceOf('deliverables', id, label),
    };
    deliverableEvidence.set(id, item.evidence);
    deliverableItems.push(item);

    if (status && !DELIVERABLE_STATUS_SET.has(status)) {
      deliverableCounts.unrecognisedStatus++;
      addWarning(
        'deliverable_status_unrecognised',
        'conflict',
        L('warnDeliverableStatusUnrecognised', { label, status }),
        [item.evidence]
      );
    }
    if (isOpenDeliverable(deliverable)) {
      deliverableCounts.open++;
      if (!item.dueAt) deliverableCounts.missingDueDate++;
      if (!text(deliverable.phase)) deliverableCounts.missingPhase++;
      if (item.overdue) {
        deliverableCounts.overdue++;
        overdueDeliverables.push(item);
      }
    } else if (status === 'delivered') deliverableCounts.delivered++;
    else if (status === 'approved') deliverableCounts.approved++;
    else if (status === 'cancelled') deliverableCounts.cancelled++;

    if ((status === 'delivered' || status === 'approved') && !num(deliverable.actualCompletedAt)) {
      addWarning(
        'deliverable_terminal_without_completion_date',
        'conflict',
        L('warnDeliverableTerminalNoCompletion', { label, status }),
        [item.evidence]
      );
    }
    if (isOpenDeliverable(deliverable) && num(deliverable.actualCompletedAt)) {
      addWarning(
        'deliverable_completion_date_on_open',
        'conflict',
        L('warnDeliverableCompletionOnOpen', { label, status: status || L('noStatus') }),
        [item.evidence]
      );
    }
    const plannedStart = num(deliverable.plannedStart);
    if (plannedStart && item.dueAt && plannedStart > item.dueAt) {
      addWarning(
        'deliverable_start_after_due',
        'conflict',
        L('warnDeliverableStartAfterDue', { label }),
        [item.evidence]
      );
    }
  }

  // Duplicate deliverable codes are a register-integrity conflict.
  const codeGroups = new Map<string, OverviewDeliverable[]>();
  for (const deliverable of deliverables) {
    const code = text(deliverable.code).toUpperCase();
    if (!code) continue;
    const list = codeGroups.get(code) ?? [];
    list.push(deliverable);
    codeGroups.set(code, list);
  }
  for (const [code, rows] of codeGroups) {
    if (rows.length < 2) continue;
    addWarning(
      'deliverable_duplicate_code',
      'conflict',
      L('warnDeliverableDuplicateCode', { code, n: rows.length }),
      rows
        .map((r) => deliverableEvidence.get(text(r.id)))
        .filter((e): e is EvidenceRef => Boolean(e))
    );
  }

  // ── Phases ─────────────────────────────────────────────────────────────────
  const phaseMap = new Map<
    string,
    {
      names: Set<string>;
      tasks: OverviewTask[];
      deliverables: OverviewDeliverable[];
    }
  >();
  const addToPhase = (rawName: string, kind: 'task' | 'deliverable', row: any): void => {
    const display = text(rawName);
    if (!display) return;
    const key = display.toLowerCase();
    const entry = phaseMap.get(key) ?? { names: new Set<string>(), tasks: [], deliverables: [] };
    entry.names.add(display);
    if (kind === 'task') entry.tasks.push(row);
    else entry.deliverables.push(row);
    phaseMap.set(key, entry);
  };
  for (const task of tasks) {
    for (const tag of stringArray(task.tags)) {
      if (!tag.startsWith('phase:')) continue;
      const name = tag.slice('phase:'.length).trim();
      if (name) addToPhase(name, 'task', task);
    }
  }
  for (const deliverable of deliverables) {
    if (text(deliverable.phase)) addToPhase(text(deliverable.phase), 'deliverable', deliverable);
  }

  const phases: PhaseRollup[] = [];
  for (const entry of phaseMap.values()) {
    const displayNames = [...entry.names].sort(cmpText);
    const name = displayNames[0];
    if (displayNames.length > 1) {
      addWarning(
        'phase_name_variants',
        'warning',
        L('warnPhaseNameVariants', {
        name,
        n: displayNames.length,
        spellings: displayNames.join(', '),
      }),
        []
      );
    }
    let completedTaskCount = 0;
    let openTaskCount = 0;
    let overdueTaskCount = 0;
    let missingTaskDueCount = 0;
    let deliveredCount = 0;
    let approvedDeliverableCount = 0;
    let openDeliverableCount = 0;
    let overdueDeliverableCount = 0;
    let missingDeliverableDueCount = 0;
    let cancelledDeliverableCount = 0;
    let unrecognisedStatusCount = 0;
    let nextDueAt: number | null = null;
    const evidence: EvidenceRef[] = [];

    for (const task of entry.tasks) {
      const id = text(task.id);
      const status = statusOf(task);
      if (status && !TASK_STATUS_SET.has(status)) unrecognisedStatusCount++;
      if (isCompletedTask(task)) completedTaskCount++;
      if (isOpenTask(task)) {
        openTaskCount++;
        const due = num(task.dueDate);
        if (!due) missingTaskDueCount++;
        else {
          if (isPastDeadline(due, now)) overdueTaskCount++;
          if (nextDueAt === null || due < nextDueAt) nextDueAt = due;
        }
      }
      if (evidence.length < MAX_PHASE_EVIDENCE) evidence.push(taskEvidence.get(id)!);
    }
    for (const deliverable of entry.deliverables) {
      const id = text(deliverable.id);
      const status = statusOf(deliverable);
      if (status && !DELIVERABLE_STATUS_SET.has(status)) unrecognisedStatusCount++;
      if (isCompletedDeliverable(status)) deliveredCount++;
      if (status === 'approved') approvedDeliverableCount++;
      else if (status === 'cancelled') cancelledDeliverableCount++;
      if (isOpenDeliverable(deliverable)) {
        openDeliverableCount++;
        const due = num(deliverable.plannedDue);
        if (!due) missingDeliverableDueCount++;
        else {
          if (isPastDeadline(due, now)) overdueDeliverableCount++;
          if (nextDueAt === null || due < nextDueAt) nextDueAt = due;
        }
      }
      if (evidence.length < MAX_PHASE_EVIDENCE) evidence.push(deliverableEvidence.get(id)!);
    }

    const total = entry.tasks.length + entry.deliverables.length;
    const open = openTaskCount + openDeliverableCount;
    const completed = completedTaskCount + deliveredCount;
    const cancelled = cancelledDeliverableCount;
    let state: PhaseRollup['state'];
    if (unrecognisedStatusCount > 0) state = 'unknown';
    else if (total === 0) state = 'unknown';
    else if (open === 0 && completed > 0) state = 'complete';
    else if (open === 0 && completed === 0 && cancelled > 0) state = 'closed';
    else if (completed > 0) state = 'in_progress';
    else state = 'not_started';

    phases.push({
      name,
      taskCount: entry.tasks.length,
      completedTaskCount,
      openTaskCount,
      overdueTaskCount,
      missingTaskDueCount,
      deliverableCount: entry.deliverables.length,
      deliveredCount,
      approvedDeliverableCount,
      openDeliverableCount,
      overdueDeliverableCount,
      missingDeliverableDueCount,
      cancelledDeliverableCount,
      unrecognisedStatusCount,
      nextDueAt,
      state,
      evidence: evidence
        .filter((e): e is EvidenceRef => Boolean(e))
        .sort((a, b) => {
          const bySource = cmpText(a.source, b.source);
          return bySource !== 0 ? bySource : cmpText(a.id, b.id);
        }),
    });
  }
  phases.sort((a, b) => {
    if (a.nextDueAt !== b.nextDueAt) {
      if (a.nextDueAt === null) return 1;
      if (b.nextDueAt === null) return -1;
      return a.nextDueAt - b.nextDueAt;
    }
    return cmpText(a.name.toLowerCase(), b.name.toLowerCase());
  });

  if (deliverableCounts.missingPhase > 0) {
    unknowns.push(L('unknownDeliverablesMissingPhase', { n: deliverableCounts.missingPhase }));
  }
  if (profile?.currentPhase) {
    const declared = profile.currentPhase.trim().toLowerCase();
    if (phases.length > 0 && !phaseMap.has(declared)) {
      addWarning(
        'profile_phase_not_in_records',
        'conflict',
        L('warnProfilePhaseNotInRecords', { phase: profile.currentPhase }),
        []
      );
    }
  }

  // ── Risks ──────────────────────────────────────────────────────────────────
  const riskCounts = {
    total: risks.length,
    open: 0,
    closed: 0,
    criticalOpen: 0,
    highOpen: 0,
    mediumOpen: 0,
    lowOpen: 0,
    overdueDueDate: 0,
    missingOwner: 0,
    unrecognisedStatus: 0,
  };
  const riskItems: RiskItem[] = [];
  for (const risk of risks) {
    const id = text(risk.id);
    const status = statusOf(risk);
    const label = riskLabel(risk);
    const score = riskScoreOf(risk);
    const level = riskLevel(score);
    const dueAt = num(risk.dueDate);
    const open = isOpenRisk(risk);
    const item: RiskItem = {
      id,
      source: 'risks',
      label,
      status: status || null,
      dueAt,
      overdue: open && dueAt !== null && isPastDeadline(dueAt, now),
      evidence: evidenceOf('risks', id, label),
      ownerField: 'owner',
      owner: text(risk.owner) || null,
      level,
      score,
      unknownStatus: Boolean(status) && !RISK_STATUS_SET.has(status),
    };
    riskItems.push(item);
    if (open) {
      riskCounts.open++;
      if (level === 'critical') riskCounts.criticalOpen++;
      else if (level === 'high') riskCounts.highOpen++;
      else if (level === 'medium') riskCounts.mediumOpen++;
      else riskCounts.lowOpen++;
      if (item.overdue) riskCounts.overdueDueDate++;
      if (!text(risk.owner)) riskCounts.missingOwner++;
    } else {
      riskCounts.closed++;
    }
    if (item.unknownStatus) {
      riskCounts.unrecognisedStatus++;
      addWarning(
        'risk_status_unrecognised',
        'conflict',
        L('warnRiskStatusUnrecognised', { label, status }),
        [item.evidence]
      );
    }
  }
  const LEVEL_RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const;
  const atRisk = riskItems
    .filter((r) => isOpenRisk({ status: r.status }))
    .sort((a, b) => {
      const byLevel = LEVEL_RANK[a.level] - LEVEL_RANK[b.level];
      if (byLevel !== 0) return byLevel;
      if (a.score !== b.score) return b.score - a.score;
      return compareByDueThenId(a, b);
    });
  const overdueRisks = atRisk.filter((r) => r.overdue);

  // ── RFIs ───────────────────────────────────────────────────────────────────
  const rfiCounts = {
    total: rfis.length,
    awaiting: 0,
    overdue: 0,
    answeredNotClosed: 0,
    terminal: 0,
    missingResponseDue: 0,
    unrecognisedStatus: 0,
  };
  const rfiItems: OverviewItem[] = [];
  const decisions: DecisionItem[] = [];
  for (const rfi of rfis) {
    const id = text(rfi.id);
    const status = statusOf(rfi);
    const label = rfiLabel(rfi);
    const dueAt = num(rfi.responseDue);
    const awaiting = isAwaitingResponse(rfi);
    const item: OverviewItem = {
      id,
      source: 'rfis',
      label,
      status: status || null,
      dueAt,
      overdue: isOverdueRfi(rfi, now),
      evidence: evidenceOf('rfis', id, label),
      ownerField: 'assigned to',
      owner: text(rfi.assignedTo) || null,
    };
    rfiItems.push(item);
    if (awaiting) {
      rfiCounts.awaiting++;
      if (item.overdue) rfiCounts.overdue++;
      if (!dueAt) rfiCounts.missingResponseDue++;
      decisions.push({
        ...item,
        kind: 'rfi_awaiting',
      detail: item.overdue
        ? L('detailRfiAwaitingOverdue')
        : L('detailRfiAwaiting'),
      });
    } else if (isOpenRfi(rfi)) {
      const knownStatus = !status || RFI_STATUS_SET.has(status);
      rfiCounts.answeredNotClosed++;
      decisions.push({
        ...item,
        kind: 'rfi_close_out',
      detail: knownStatus
        ? L('detailRfiCloseOut')
        : L('detailRfiUnrecognised', { status }),
      });
    } else {
      rfiCounts.terminal++;
    }
    if (status && !RFI_STATUS_SET.has(status)) {
      rfiCounts.unrecognisedStatus++;
      addWarning(
        'rfi_status_unrecognised',
        'conflict',
        L('warnRfiStatusUnrecognised', { label, status }),
        [item.evidence]
      );
    }
    const answerText = text((rfi as any).response) || text(rfi.answer);
    if (status === 'answered' && !answerText) {
      addWarning(
        'rfi_answered_without_answer',
        'conflict',
        L('warnRfiAnsweredWithoutAnswer', { label }),
        [item.evidence]
      );
    }
    if (answerText && !num(rfi.answeredAt)) {
      addWarning(
        'rfi_answer_without_date',
        'warning',
        L('warnRfiAnswerWithoutDate', { label }),
        [item.evidence]
      );
    }
  }

  const rfiNumberGroups = new Map<string, OverviewRfi[]>();
  for (const rfi of rfis) {
    const no = text(rfi.rfiNo).toUpperCase();
    if (!no) continue;
    const list = rfiNumberGroups.get(no) ?? [];
    list.push(rfi);
    rfiNumberGroups.set(no, list);
  }
  for (const [no, rows] of rfiNumberGroups) {
    if (rows.length < 2) continue;
    addWarning(
      'rfi_duplicate_number',
      'conflict',
      L('warnRfiDuplicateNumber', { no, n: rows.length }),
      rows.map((r) => evidenceOf('rfis', text(r.id), rfiLabel(r)))
    );
  }

  // ── Change orders ──────────────────────────────────────────────────────────
  const coCounts = {
    total: changeOrders.length,
    pending: 0,
    overdueDecision: 0,
    pendingCostExposure: 0,
    missingDecisionDate: 0,
    unrecognisedStatus: 0,
  };
  const coItems: OverviewItem[] = [];
  for (const co of changeOrders) {
    const id = text(co.id);
    const status = statusOf(co);
    const label = coLabel(co);
    const dueAt = num(co.dateRequired);
    const pending = isPendingChangeOrder(co);
    const item: OverviewItem = {
      id,
      source: 'change_orders',
      label,
      status: status || null,
      dueAt,
      overdue: pending && dueAt !== null && isPastDeadline(dueAt, now),
      evidence: evidenceOf('change_orders', id, label),
    };
    coItems.push(item);
    if (pending) {
      coCounts.pending++;
      coCounts.pendingCostExposure += num(co.costImpact) ?? 0;
      if (item.overdue) coCounts.overdueDecision++;
      if (!dueAt) coCounts.missingDecisionDate++;
      decisions.push({
        ...item,
        kind: 'change_order',
      detail: item.overdue
        ? L('detailCoDecisionOverdue')
        : L('detailCoDecision'),
      });
    }
    if (status && !CO_STATUS_SET.has(status)) {
      coCounts.unrecognisedStatus++;
      addWarning(
        'change_order_status_unrecognised',
        'conflict',
        L('warnCoStatusUnrecognised', { label, status }),
        [item.evidence]
      );
    }
  }

  const coNumberGroups = new Map<string, OverviewChangeOrder[]>();
  for (const co of changeOrders) {
    const no = text(co.coNumber).toUpperCase();
    if (!no) continue;
    const list = coNumberGroups.get(no) ?? [];
    list.push(co);
    coNumberGroups.set(no, list);
  }
  for (const [no, rows] of coNumberGroups) {
    if (rows.length < 2) continue;
    addWarning(
      'change_order_duplicate_number',
      'conflict',
      L('warnCoDuplicateNumber', { no, n: rows.length }),
      rows.map((r) => evidenceOf('change_orders', text(r.id), coLabel(r)))
    );
  }

  // ── Coordination ───────────────────────────────────────────────────────────
  const coordination = {
    milestonesTotal: coordinationMilestones.length,
    milestonesOutstanding: 0,
    milestonesOverdue: 0,
    milestonesMissingTarget: 0,
    interfacesTotal: coordinationInterfaces.length,
    interfacesBlocked: 0,
    interfacesOverdue: 0,
    interfacesMissingNeededBy: 0,
  };
  const milestoneItems: MilestoneItem[] = [];
  const overdueCoordination: OverviewItem[] = [];
  for (const milestone of coordinationMilestones) {
    const id = text(milestone.id);
    const status = statusOf(milestone);
    const label = milestoneLabel(milestone);
    const dueAt = num(milestone.targetDate);
    const terminal = isTerminalMilestoneStatus(status);
    const unknownStatus = Boolean(status) && !MILESTONE_STATUS_SET.has(status);
    const item: MilestoneItem = {
      id,
      source: 'coordination_milestones',
      label,
      status: status || null,
      dueAt,
      overdue: !terminal && dueAt !== null && isPastDeadline(dueAt, now),
      evidence: evidenceOf('coordination_milestones', id, label),
      sequence: typeof milestone.sequence === 'number' ? milestone.sequence : null,
      unknownStatus,
      missingDueDate: !terminal && !dueAt,
    };
    milestoneItems.push(item);
    if (!terminal) {
      coordination.milestonesOutstanding++;
      if (item.overdue) {
        coordination.milestonesOverdue++;
        overdueCoordination.push(item);
      }
      if (!dueAt) coordination.milestonesMissingTarget++;
    }
    if (unknownStatus) {
      addWarning(
        'coordination_milestone_status_unrecognised',
        'conflict',
        L('warnMilestoneStatusUnrecognised', { label, status }),
        [item.evidence]
      );
    }
  }
  milestoneItems.sort((a, b) => {
    const seqA = a.sequence ?? Number.MAX_SAFE_INTEGER;
    const seqB = b.sequence ?? Number.MAX_SAFE_INTEGER;
    if (seqA !== seqB) return seqA - seqB;
    return compareByDueThenId(a, b);
  });

  for (const iface of coordinationInterfaces) {
    const id = text(iface.id);
    const status = statusOf(iface);
    const label = interfaceLabel(iface);
    const dueAt = num(iface.neededBy);
    const terminal = isTerminalInterfaceStatus(status);
    const unknownStatus = Boolean(status) && !INTERFACE_STATUS_SET.has(status);
    const item: OverviewItem = {
      id,
      source: 'coordination_interfaces',
      label,
      status: status || null,
      dueAt,
      overdue: !terminal && dueAt !== null && isPastDeadline(dueAt, now),
      evidence: evidenceOf('coordination_interfaces', id, label),
      ownerField: 'owner',
      owner: text(iface.owner) || null,
    };
    if (status === 'blocked') coordination.interfacesBlocked++;
    if (!terminal) {
      if (item.overdue) {
        coordination.interfacesOverdue++;
        overdueCoordination.push(item);
      }
      if (!dueAt) coordination.interfacesMissingNeededBy++;
      if (status === 'blocked' || item.overdue) {
        decisions.push({
          ...item,
          kind: 'coordination_interface',
      detail:
        status === 'blocked'
          ? L('detailCoordinationBlocked')
          : L('detailCoordinationOverdue'),
        });
      }
    }
    if (unknownStatus) {
      addWarning(
        'coordination_interface_status_unrecognised',
        'conflict',
        L('warnInterfaceStatusUnrecognised', { label, status }),
        [item.evidence]
      );
    }
  }

  // ── Meeting minutes ────────────────────────────────────────────────────────
  const meetingCounts = {
    total: meetingMinutes.length,
    latestAt: null as number | null,
    itemsWithRequiredDate: 0,
    itemsPastRequiredDate: 0,
    unparsedRequiredDate: 0,
  };
  let meetingActionsMissingOwner = 0;
  for (const minutes of meetingMinutes) {
    const id = text(minutes.id);
    const dateText = text(minutes.meetingDate) || text(minutes.data?.date);
    const day = dateText ? parseIsoDay(dateText) : null;
    if (day !== null) {
      if (meetingCounts.latestAt === null || day > meetingCounts.latestAt) {
        meetingCounts.latestAt = day;
      }
    } else {
      addWarning(
        'meeting_minutes_missing_date',
        'warning',
        L('warnMeetingNoDate', { label: meetingLabel(minutes) }),
        [evidenceOf('meeting_minutes', id, meetingLabel(minutes))]
      );
    }

    for (const item of minutes.data?.items ?? []) {
      const requiredText = text(item.dateRequired);
      if (!requiredText) continue;
      const required = parseIsoDay(requiredText);
      if (required === null) {
        meetingCounts.unparsedRequiredDate++;
        continue;
      }
      meetingCounts.itemsWithRequiredDate++;
      if (!text(item.actionBy)) meetingActionsMissingOwner++;
      if (endOfDay(required) < now) {
        meetingCounts.itemsPastRequiredDate++;
        const itemNo = text(item.itemNo);
        const label = `${meetingLabel(minutes)}${itemNo ? ` — item ${itemNo}` : ''}`;
        decisions.push({
          id,
          source: 'meeting_minutes',
          label,
          status: 'recorded',
          dueAt: required,
          overdue: true,
          evidence: evidenceOf('meeting_minutes', id, label),
          ownerField: 'action owner',
          owner: text(item.actionBy) || null,
          kind: 'meeting_action',
      detail: L('detailMeetingActionPast'),
        });
      }
    }
  }

  // ── Blocked-by-decision review of the assembled lists ─────────────────────
  // A pending change order, an open RFI or a blocked coordination interface is
  // a project-level decision the owner may need to make; the per-task link is
  // only claimed when `entity_links` proves it.

  // ── Overdue lists ──────────────────────────────────────────────────────────
  const overdue = {
    tasks: [...overdueTasks].sort(compareByDueThenId),
    deliverables: [...overdueDeliverables].sort(compareByDueThenId),
    risks: [...overdueRisks].sort(compareByDueThenId),
    rfis: rfiItems.filter((i) => i.overdue).sort(compareByDueThenId),
    changeOrders: coItems.filter((i) => i.overdue).sort(compareByDueThenId),
    coordination: [...overdueCoordination].sort(compareByDueThenId),
  };

  // ── Data integrity ─────────────────────────────────────────────────────────
  if (isTerminalProjectStatus(projectStatus)) {
    const openWork =
      taskCounts.open + deliverableCounts.open + rfiCounts.awaiting + rfiCounts.answeredNotClosed;
    if (openWork > 0) {
      addWarning(
        'project_terminal_with_open_work',
        'conflict',
        L('warnProjectTerminalWithOpenWork', { status: projectStatus, n: openWork }),
        []
      );
    }
  }
  // A non-active lifecycle is NOT a conflict: it is an authority instruction,
  // and the overview is readable in every state. It is stated in the project
  // block (and `lifecycleKnown` distinguishes a typo from `active`).
  const integritySets: Array<{
    source: EvidenceRef['source'];
    rows: Array<{ id?: unknown; createdAt?: unknown; updatedAt?: unknown }>;
    labelOf: (row: any) => string;
  }> = [
    { source: 'tasks', rows: tasks, labelOf: taskLabel },
    { source: 'deliverables', rows: deliverables, labelOf: deliverableLabel },
    { source: 'risks', rows: risks, labelOf: riskLabel },
    { source: 'rfis', rows: rfis, labelOf: rfiLabel },
    { source: 'change_orders', rows: changeOrders, labelOf: coLabel },
    {
      source: 'coordination_milestones',
      rows: coordinationMilestones,
      labelOf: milestoneLabel,
    },
    {
      source: 'coordination_interfaces',
      rows: coordinationInterfaces,
      labelOf: interfaceLabel,
    },
  ];
  for (const group of integritySets) {
    for (const row of group.rows) {
      const created = num(row.createdAt);
      const updated = num(row.updatedAt);
      if (created && updated && updated < created) {
        addWarning(
          'updated_before_created',
          'info',
          L('warnUpdatedBeforeCreated', {
        source: sourceLabelFor(language, group.source),
        label: group.labelOf(row),
      }),
          [evidenceOf(group.source, text(row.id), group.labelOf(row))]
        );
      }
    }
  }

  // ── Changes since the previous review ─────────────────────────────────────
  const changeItems: ChangeItem[] = [];
  const changeBySource: Partial<Record<EvidenceRef['source'], number>> = {};
  const baselineMark: ReviewMark | null =
    baseline.mode === 'recorded'
      ? baseline.mark
      : baseline.mode === 'explicit'
        ? { at: baseline.at, id: '' }
        : null;

  if (baselineMark) {
    const pushChange = (
      source: EvidenceRef['source'],
      row: { id?: unknown; createdAt?: unknown; updatedAt?: unknown },
      label: string
    ): void => {
      const mark = markOf(row);
      if (!mark || !afterMark(mark, baselineMark)) return;
      const createdAt = num(row.createdAt);
      changeItems.push({
        source,
        id: mark.id,
        label,
        at: mark.at,
        changeType: createdAt !== null && createdAt > baselineMark.at ? 'created' : 'updated',
      });
      changeBySource[source] = (changeBySource[source] ?? 0) + 1;
    };
    pushChange('project', project as any, `Project "${text(project.name) || '(unnamed project)'}"`);
    for (const task of tasks) pushChange('tasks', task, taskLabel(task));
    for (const d of deliverables) pushChange('deliverables', d, deliverableLabel(d));
    for (const risk of risks) pushChange('risks', risk, riskLabel(risk));
    for (const rfi of rfis) pushChange('rfis', rfi, rfiLabel(rfi));
    for (const co of changeOrders) pushChange('change_orders', co, coLabel(co));
    for (const minutes of meetingMinutes) {
      pushChange('meeting_minutes', minutes, meetingLabel(minutes));
    }
    for (const milestone of coordinationMilestones) {
      pushChange('coordination_milestones', milestone, milestoneLabel(milestone));
    }
    for (const iface of coordinationInterfaces) {
      pushChange('coordination_interfaces', iface, interfaceLabel(iface));
    }
  }
  changeItems.sort((a, b) => {
    if (a.at !== b.at) return b.at - a.at;
    const byId = cmpText(a.id, b.id);
    return byId !== 0 ? byId : cmpText(a.source, b.source);
  });

  const changesSince: ChangeSummary =
    baselineMark === null
      ? {
          mode: 'none',
          baselineAt: null,
          baselineId: null,
          total: 0,
          bySource: {},
          items: [],
          deletionsDetectable: false,
        }
      : {
          mode: baseline.mode === 'recorded' ? 'recorded' : 'explicit',
          baselineAt: baselineMark.at,
          baselineId: baseline.mode === 'recorded' ? baselineMark.id : null,
          total: changeItems.length,
          bySource: changeBySource,
          items: changeItems.slice(0, MAX_CHANGE_ITEMS),
          deletionsDetectable: false,
        };

  // ── Unknowns ───────────────────────────────────────────────────────────────
  if (taskCounts.missingDueDate > 0) {
    unknowns.push(L('unknownTasksMissingDue', { n: taskCounts.missingDueDate }));
  }
  if (taskCounts.missingAssignee > 0) {
    unknowns.push(L('unknownTasksMissingAssignee', { n: taskCounts.missingAssignee }));
  }
  if (deliverableCounts.missingDueDate > 0) {
    unknowns.push(L('unknownDeliverablesMissingDue', { n: deliverableCounts.missingDueDate }));
  }
  if (riskCounts.missingOwner > 0) {
    unknowns.push(L('unknownRisksMissingOwner', { n: riskCounts.missingOwner }));
  }
  if (rfiCounts.missingResponseDue > 0) {
    unknowns.push(L('unknownRfisMissingResponseDue', { n: rfiCounts.missingResponseDue }));
  }
  if (coCounts.missingDecisionDate > 0) {
    unknowns.push(L('unknownChangeOrdersMissingDecisionDate', { n: coCounts.missingDecisionDate }));
  }
  if (coordination.milestonesMissingTarget > 0) {
    unknowns.push(L('unknownMilestonesMissingTarget', { n: coordination.milestonesMissingTarget }));
  }
  if (coordination.interfacesMissingNeededBy > 0) {
    unknowns.push(L('unknownInterfacesMissingNeededBy', { n: coordination.interfacesMissingNeededBy }));
  }
  if (meetingCounts.unparsedRequiredDate > 0) {
    unknowns.push(L('unknownMeetingUnparsedDate', { n: meetingCounts.unparsedRequiredDate }));
  }
  if (meetingActionsMissingOwner > 0) {
    unknowns.push(L('unknownMeetingMissingOwner', { n: meetingActionsMissingOwner }));
  }
  for (const failure of sourceFailures) {
    unknowns.push(
      L('unknownSourceCouldNotBeRead', {
        source: sourceLabelFor(language, failure.source),
        error: failure.error,
      })
    );
  }
  unknowns.push(L('unknownNoCompletion'));
  if (baselineMark) {
    unknowns.push(L('unknownDeletions'));
  }

  // ── Computed priorities ────────────────────────────────────────────────────
  const nextLookCandidates: Array<NextLookItem & { rank: number }> = [];
  const pushNext = (
    rank: number,
    item: Omit<NextLookItem, 'evidence'> & { evidence: EvidenceRef[] }
  ): void => {
    nextLookCandidates.push({ ...item, rank });
  };
  for (const risk of atRisk) {
    if (risk.overdue) {
      pushNext(risk.level === 'critical' ? 0 : 1, {
        code: 'overdue_risk',
        label: risk.label,
        detail: L('nextDetailOverdueRisk', {
          level: riskLevelWord(language, risk.level),
          score: risk.score,
        }),
        dueAt: risk.dueAt,
        evidence: [risk.evidence],
      });
    } else if (risk.level === 'critical' || risk.level === 'high') {
      pushNext(4, {
        code: 'open_high_risk',
        label: risk.label,
        detail: L('nextDetailOpenHighRisk', {
          level: riskLevelWord(language, risk.level),
          score: risk.score,
        }),
        dueAt: risk.dueAt,
        evidence: [risk.evidence],
      });
    }
  }
  for (const rfi of overdue.rfis) {
    pushNext(2, {
      code: 'overdue_rfi',
      label: rfi.label,
      detail: L('nextDetailOverdueRfi'),
      dueAt: rfi.dueAt,
      evidence: [rfi.evidence],
    });
  }
  for (const task of blockedTasks) {
    if (task.overdue) {
      pushNext(3, {
        code: 'overdue_blocked_task',
        label: task.label,
        detail: L('nextDetailBlockedOverdue'),
        dueAt: task.dueAt,
        evidence: [task.evidence, ...task.blockedBy.map((b) => evidenceOf(kindSource(b.kind), b.id, b.label))],
      });
    } else {
      pushNext(5, {
        code: 'blocked_task',
        label: task.label,
        detail: task.unknownReason
          ? L('nextDetailBlockedNoBlocker')
          : L('nextDetailBlockedBy', { n: task.blockedBy.length }),
        dueAt: task.dueAt,
        evidence: [task.evidence, ...task.blockedBy.map((b) => evidenceOf(kindSource(b.kind), b.id, b.label))],
      });
    }
  }
  for (const deliverable of overdue.deliverables) {
    pushNext(6, {
      code: 'overdue_deliverable',
      label: deliverable.label,
      detail: L('nextDetailOverdueDeliverable'),
      dueAt: deliverable.dueAt,
      evidence: [deliverable.evidence],
    });
  }
  for (const co of overdue.changeOrders) {
    pushNext(7, {
      code: 'overdue_change_order',
      label: co.label,
      detail: L('nextDetailOverdueCo'),
      dueAt: co.dueAt,
      evidence: [co.evidence],
    });
  }
  for (const item of overdue.coordination) {
    pushNext(8, {
      code: 'overdue_coordination',
      label: item.label,
      detail: L('nextDetailOverdueCoordination'),
      dueAt: item.dueAt,
      evidence: [item.evidence],
    });
  }
  for (const decision of decisions) {
    if (decision.kind !== 'meeting_action' || !decision.overdue) continue;
    pushNext(9, {
      code: 'meeting_action_past_date',
      label: decision.label,
      detail: decision.detail,
      dueAt: decision.dueAt,
      evidence: [decision.evidence],
    });
  }
  for (const warning of warnings) {
    if (warning.severity !== 'conflict') continue;
    pushNext(10, {
      code: `data_conflict:${warning.code}`,
      label: warning.message,
      detail: L('nextDetailConflict'),
      dueAt: null,
      evidence: [...warning.evidence]
        .sort((a, b) => {
          const bySource = cmpText(a.source, b.source);
          return bySource !== 0 ? bySource : cmpText(a.id, b.id);
        })
        .slice(0, 5),
    });
  }
  for (const task of taskItems) {
    if (!isOpenTask({ status: task.status }) || task.dueAt === null) continue;
    if (task.dueAt >= now && task.dueAt <= now + 7 * DAY_MS) {
      pushNext(11, {
        code: 'due_soon_task',
        label: task.label,
        detail: L('nextDetailDueSoonTask'),
        dueAt: task.dueAt,
        evidence: [task.evidence],
      });
    }
  }
  for (const deliverable of deliverableItems) {
    if (!isOpenDeliverable({ status: deliverable.status }) || deliverable.dueAt === null) continue;
    if (deliverable.dueAt >= now && deliverable.dueAt <= now + 7 * DAY_MS) {
      pushNext(11, {
        code: 'due_soon_deliverable',
        label: deliverable.label,
        detail: L('nextDetailDueSoonDeliverable'),
        dueAt: deliverable.dueAt,
        evidence: [deliverable.evidence],
      });
    }
  }

  nextLookCandidates.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.dueAt !== b.dueAt) {
      if (a.dueAt === null) return 1;
      if (b.dueAt === null) return -1;
      return a.dueAt - b.dueAt;
    }
    const byLabel = cmpText(a.label.toLowerCase(), b.label.toLowerCase());
    if (byLabel !== 0) return byLabel;
    const byCode = cmpText(a.code, b.code);
    if (byCode !== 0) return byCode;
    return cmpText(a.evidence[0]?.id ?? '', b.evidence[0]?.id ?? '');
  });
  // The roll-up exposes the whole computed priority list. Presentation caps
  // it (`renderProjectOverview`); the model and any future UI can decide how
  // much of the computed list to show.
  const nextLook: NextLookItem[] = nextLookCandidates.map(({ rank, ...item }) => {
    void rank;
    return item;
  });

  // ── Review mark ────────────────────────────────────────────────────────────
  const reviewMark = reviewMarks.reduce<ReviewMark | null>(
    (best, mark) => laterMark(best, mark),
    null
  );

  const failedSources = new Set(coverage.failed.map((f) => f.source));

  // Warnings are derived in input order while the rows are visited; sorting
  // them (and their evidence) makes the whole roll-up independent of the order
  // the IPC rows happened to arrive in.
  warnings.sort((a, b) => {
    const byCode = cmpText(a.code, b.code);
    if (byCode !== 0) return byCode;
    const byMessage = cmpText(a.message, b.message);
    if (byMessage !== 0) return byMessage;
    return cmpText(a.evidence[0]?.id ?? '', b.evidence[0]?.id ?? '');
  });
  for (const warning of warnings) {
    warning.evidence.sort((a, b) => {
      const bySource = cmpText(a.source, b.source);
      return bySource !== 0 ? bySource : cmpText(a.id, b.id);
    });
  }

  return {
    readOnly: true,
    generatedAt: now,
    project: {
      id: projectId,
      name: text(project.name) || '(unnamed project)',
      projectNr: text(project.projectNr) || null,
      status: projectStatus,
      statusKnown: projectStatusKnown,
      lifecycle,
      lifecycleKnown,
      startDate,
      endDate,
      endDateKnown: endDate !== null,
      budget: num(project.budget),
      operatingProfile: profile,
    },
    counts: {
      tasks: taskCounts,
      deliverables: deliverableCounts,
      risks: riskCounts,
      rfis: rfiCounts,
      changeOrders: coCounts,
      meetingMinutes: meetingCounts,
      coordination,
    },
    phases,
    milestones: milestoneItems,
    outstandingDeliverables: deliverableItems
      .filter((d) => isOpenDeliverable({ status: d.status }))
      .sort(compareByDueThenId),
    overdue,
    blockedTasks,
    atRisk,
    decisions: decisions
      .filter((d) => !failedSources.has(d.source))
      .sort((a, b) => {
        if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
        const byDue = compareByDueThenId(a, b);
        return byDue !== 0 ? byDue : cmpText(a.kind, b.kind);
      }),
    changesSince,
    dataWarnings: warnings,
    dataWarningsTruncated: warningsTruncated,
    unknowns,
    nextLook,
    coverage,
    reviewMark,
  };
}

function kindSource(kind: BlockedTaskItem['blockedBy'][number]['kind']): EvidenceRef['source'] {
  switch (kind) {
    case 'task':
      return 'tasks';
    case 'rfi':
      return 'rfis';
    case 'risk':
      return 'risks';
    case 'change_order':
      return 'change_orders';
    case 'coordination_interface':
      return 'coordination_interfaces';
  }
}

/**
 * Exported for tests: no KEY in the roll-up may be a completion percentage.
 * Key names are checked rather than the serialized text, because a user's
 * priority note may legitimately contain the word "percent".
 */
export function overviewHasNoCompletionPercentage(overview: ProjectOverview): boolean {
  // Iterative on purpose: the repository's self-recursion guard treats every
  // self-calling helper as a stack-overflow bug, and a traversal has no reason
  // to be recursive.
  const stack: unknown[] = [overview];
  while (stack.length > 0) {
    const value = stack.pop();
    if (!value || typeof value !== 'object') continue;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (/percent/i.test(key)) return false;
      stack.push(child);
    }
  }
  return true;
}
