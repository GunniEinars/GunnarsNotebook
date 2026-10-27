/**
 * B2 — the model-facing rendering of a project roll-up.
 *
 * The model is given FACTS with canonical ids, and a separate COMPUTED
 * PRIORITIES block that is explicitly an application rule. It is never asked to
 * derive a status, a percentage or an id; it explains what is here.
 *
 * Lists are bounded. A tool result that dumps every row is unreadable on a 4B
 * CPU model and hides the one item that matters; every truncation says how many
 * remain.
 */

import { formatCurrency } from '../currencyFormat';
import { formatDate, formatDateTime } from '../dateFormat';
import type {
  BlockedTaskItem,
  ChangeSummary,
  DecisionItem,
  EvidenceRef,
  MilestoneItem,
  NextLookItem,
  OverviewItem,
  PhaseRollup,
  ProjectOverview,
  RiskItem,
} from './types';

const MAX_MILESTONES = 8;
const MAX_DELIVERABLES = 10;
const MAX_OVERDUE = 8;
const MAX_BLOCKED = 10;
const MAX_RISKS = 8;
const MAX_DECISIONS = 12;
const MAX_CHANGES = 12;
const MAX_NEXT = 12;
const MAX_WARNINGS = 12;

function date(timestamp: number | null): string {
  return timestamp === null ? 'no date' : formatDate(timestamp);
}

function count(n: number, singular: string, plural = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

function withPeriod(sentence: string): string {
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function idSuffix(evidence: EvidenceRef): string {
  return `(ID: ${evidence.id})`;
}

function sourceFailed(overview: ProjectOverview, source: string): boolean {
  return overview.coverage.failed.some((f) => f.source === source);
}

function listOrNone(
  lines: string[],
  total: number,
  cap: number,
  none: string
): string[] {
  if (total === 0) return [none];
  const out = lines.slice(0, cap);
  if (total > cap) out.push(`… and ${total - cap} more.`);
  return out;
}

function phaseLine(phase: PhaseRollup): string {
  const taskBits: string[] = [];
  if (phase.taskCount > 0) {
    taskBits.push(
      `${count(phase.taskCount, 'task')} (${phase.completedTaskCount} done, ${phase.openTaskCount} open${
        phase.overdueTaskCount ? `, ${phase.overdueTaskCount} overdue` : ''
      }${phase.missingTaskDueCount ? `, ${phase.missingTaskDueCount} without a due date` : ''})`
    );
  }
  const deliverableBits: string[] = [];
  if (phase.deliverableCount > 0) {
    const approved = Math.max(0, Math.min(phase.approvedDeliverableCount, phase.deliveredCount));
    const deliveredOnly = phase.deliveredCount - approved;
    deliverableBits.push(
      `${count(phase.deliverableCount, 'deliverable')} (${deliveredOnly} delivered, ${approved} approved, ${
        phase.openDeliverableCount
      } open${phase.overdueDeliverableCount ? `, ${phase.overdueDeliverableCount} overdue` : ''}${
        phase.missingDeliverableDueCount
          ? `, ${phase.missingDeliverableDueCount} without a planned due date`
          : ''
      })`
    );
  }
  const parts = [...taskBits, ...deliverableBits];
  if (parts.length === 0) parts.push('no records');
  return `- ${phase.name} [${phase.state}] — ${parts.join('; ')}${
    phase.nextDueAt !== null ? `; earliest open due ${formatDate(phase.nextDueAt)}` : '; no due date'
  }`;
}

function itemLine(item: OverviewItem, extra?: string): string {
  const bits = [
    `[${item.status ?? 'no status'}]`,
    item.label,
    item.dueAt !== null ? `due ${formatDate(item.dueAt)}` : 'no due date',
  ];
  // A KNOWN owner is a fact from the row; a missing one is UNKNOWN. Only a
  // register that actually carries the field is rendered — never an inferred
  // responsibility, and never a deliverable's owner id presented as a name.
  if (item.ownerField) {
    bits.push(`${item.ownerField}: ${String(item.owner ?? '').trim() || 'UNKNOWN'}`);
  }
  if (item.overdue) bits.push('OVERDUE');
  if (extra) bits.push(extra);
  return `- ${bits.join(' — ')} ${idSuffix(item.evidence)}`;
}

function milestoneLine(milestone: MilestoneItem): string {
  return itemLine(milestone, milestone.unknownStatus ? 'unrecognised status' : undefined);
}

function riskLine(risk: RiskItem): string {
  return itemLine(
    risk,
    `${risk.level} risk, score ${risk.score}${risk.unknownStatus ? ', unrecognised status' : ''}`
  );
}

function blockedLine(task: BlockedTaskItem): string {
  const reasons = task.blockedBy.map((reason) => {
    const overdue = reason.overdue ? ', overdue' : '';
    switch (reason.kind) {
      case 'task':
        return `unfinished task "${reason.label}"${overdue} (ID: ${reason.id})`;
      case 'rfi':
        return `open RFI "${reason.label}"${overdue} (ID: ${reason.id})`;
      case 'risk':
        return `open risk "${reason.label}"${overdue} (ID: ${reason.id})`;
      case 'change_order':
        return `pending change order "${reason.label}"${overdue} (ID: ${reason.id})`;
      case 'coordination_interface':
        return `coordination handoff "${reason.label}"${overdue} (ID: ${reason.id})`;
    }
  });
  if (task.missingDependencyIds.length > 0) {
    // Identifier-only: the dependency ids belong to a row this app could not
    // resolve inside THIS project, and printing them would disclose an
    // unrelated identifier. The count is enough to act on.
    reasons.push(
      `${count(task.missingDependencyIds.length, 'dependency reference')} ${
        task.missingDependencyIds.length === 1 ? 'does' : 'do'
      } not resolve to a task in this project — UNKNOWN`
    );
  }
  if (reasons.length === 0) reasons.push('no blocker is recorded — UNKNOWN');
  return itemLine(task, `blocked by ${reasons.join('; ')}`);
}

function decisionLine(decision: DecisionItem): string {
  return itemLine(decision, decision.kind.replace(/_/g, ' '));
}

function changeLine(change: {
  source: string;
  label: string;
  at: number;
  changeType: string;
  id: string;
}): string {
  return `- [${change.source.replace(/_/g, ' ')}] ${change.label} — ${change.changeType} ${formatDateTime(
    change.at
  )} (ID: ${change.id})`;
}

function changeSummary(change: ChangeSummary): string {
  if (change.mode === 'none') {
    return (
      'No review baseline is recorded, so "what changed since the previous review" has no answer yet. ' +
      'This is UNKNOWN, not "nothing changed". A delivered overview records the baseline.'
    );
  }
  const basis =
    change.mode === 'recorded'
      ? `the recorded review at ${change.baselineAt !== null ? formatDateTime(change.baselineAt) : 'an unknown time'}`
      : `the explicit since time ${change.baselineAt !== null ? formatDateTime(change.baselineAt) : 'unknown'}`;
  if (change.total === 0) {
    return `No record read has changed since ${basis}. Deletions cannot be detected from a current-row read.`;
  }
  const bySource = Object.entries(change.bySource)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([source, n]) => `${toCount(n ?? 0, source.replace(/_/g, ' '))}`)
    .join(', ');
  const listed =
    change.items.length < change.total
      ? ` The list below shows the ${change.items.length} most recent of ${change.total}.`
      : '';
  return (
    `${change.total} record(s) changed since ${basis}${bySource ? ` (${bySource})` : ''}.${listed} ` +
    'Deletions cannot be detected from a current-row read.'
  );
}

function toCount(n: number, label: string): string {
  const singular = label.endsWith('s') ? label.slice(0, -1) : label;
  return count(n, singular, label);
}

function nextLine(item: NextLookItem, index: number): string {
  const ids = item.evidence.length > 0 ? ` — ${item.evidence.map(idSuffix).join(' ')}` : '';
  return `${index + 1}. ${item.label} — ${item.detail}${
    item.dueAt !== null ? ` (${date(item.dueAt)})` : ''
  }${ids}`;
}

export function renderProjectOverview(overview: ProjectOverview): string {
  const p = overview.project;
  const c = overview.counts;
  const out: string[] = [];

  out.push(
    'FACTS — from project records (computed by the application; READ-ONLY: nothing was changed).'
  );
  out.push(
    `Project: "${p.name}"${p.projectNr ? ` (${p.projectNr})` : ''} (ID: ${p.id})`
  );
  out.push(
    `Status: ${p.status || 'NOT RECORDED'}${p.statusKnown ? '' : ' (unrecognised or missing)'} | ` +
      `Lifecycle: ${p.lifecycle}${p.lifecycleKnown ? '' : ' (unrecognised)'} | ` +
      `Start: ${p.startDate !== null ? formatDate(p.startDate) : 'not recorded'} | ` +
      `End: ${p.endDate !== null ? formatDate(p.endDate) : 'NOT RECORDED'} | ` +
      `Budget: ${p.budget !== null ? formatCurrency(p.budget) : 'NOT RECORDED'}`
  );
  if (p.operatingProfile) {
    const bits = [
      p.operatingProfile.contractType ? `contract ${p.operatingProfile.contractType}` : '',
      p.operatingProfile.clientDisposition ? `client ${p.operatingProfile.clientDisposition}` : '',
      p.operatingProfile.currentPhase ? `declared phase ${p.operatingProfile.currentPhase}` : '',
    ].filter(Boolean);
    if (bits.length > 0) out.push(`Operating profile (user-authored): ${bits.join('; ')}`);
  }
  out.push(
    'No project completion percentage is computed: the data model has no canonical completion measure and the registers are incomplete.'
  );

  out.push('');
  out.push('FACTS — COUNTS FROM PROJECT RECORDS');
  if (sourceFailed(overview, 'tasks')) {
    out.push('- Tasks: UNKNOWN — the tasks register could not be read.');
  } else {
    out.push(
      `- Tasks: ${count(c.tasks.total, 'task')} — ${c.tasks.open} open, ${c.tasks.completed} done, ` +
        `${c.tasks.archived} archived; ${c.tasks.overdue} overdue, ${c.tasks.blocked} blocked; ` +
        `${c.tasks.missingDueDate} open without a due date, ${c.tasks.missingAssignee} open without an assignee.`
    );
  }
  if (sourceFailed(overview, 'deliverables')) {
    out.push('- Deliverables: UNKNOWN — the deliverables register could not be read.');
  } else {
    out.push(
      `- Deliverables: ${count(c.deliverables.total, 'deliverable')} — ${c.deliverables.open} open, ` +
        `${c.deliverables.delivered} delivered, ${c.deliverables.approved} approved, ` +
        `${c.deliverables.cancelled} cancelled; ${c.deliverables.overdue} overdue, ` +
        `${c.deliverables.missingDueDate} open without a planned due date.`
    );
  }
  if (sourceFailed(overview, 'risks')) {
    out.push('- Risks: UNKNOWN — the risk register could not be read.');
  } else {
    out.push(
      `- Risks: ${count(c.risks.total, 'risk')} — ${c.risks.open} open ` +
        `(${c.risks.criticalOpen} critical, ${c.risks.highOpen} high, ${c.risks.mediumOpen} medium, ${c.risks.lowOpen} low), ` +
        `${c.risks.closed} closed; ${c.risks.overdueDueDate} past their due date.`
    );
  }
  if (sourceFailed(overview, 'rfis')) {
    out.push('- RFIs: UNKNOWN — the RFI register could not be read.');
  } else {
    out.push(
      `- RFIs: ${count(c.rfis.total, 'RFI')} — ${c.rfis.awaiting} awaiting a response ` +
        `(${c.rfis.overdue} overdue), ${c.rfis.answeredNotClosed} answered but not closed, ` +
        `${c.rfis.terminal} closed/rejected/cancelled.`
    );
  }
  if (sourceFailed(overview, 'change_orders')) {
    out.push('- Change orders: UNKNOWN — the change-order register could not be read.');
  } else {
    out.push(
      `- Change orders: ${count(c.changeOrders.total, 'change order')} — ${c.changeOrders.pending} pending a decision ` +
        `(${c.changeOrders.overdueDecision} past their required date); pending cost impact ${withPeriod(
          formatCurrency(c.changeOrders.pendingCostExposure)
        )}`
    );
  }
  if (sourceFailed(overview, 'coordination_milestones') || sourceFailed(overview, 'coordination_interfaces')) {
    out.push('- Coordination: UNKNOWN — a coordination register could not be read.');
  } else {
    out.push(
      `- Coordination: ${c.coordination.milestonesOutstanding}/${c.coordination.milestonesTotal} gate(s) outstanding ` +
        `(${c.coordination.milestonesOverdue} overdue); ${c.coordination.interfacesBlocked} blocked handoff(s), ` +
        `${c.coordination.interfacesOverdue} overdue.`
    );
  }
  if (sourceFailed(overview, 'meeting_minutes')) {
    out.push('- Meeting minutes: UNKNOWN — the meeting-minutes register could not be read.');
  } else {
    out.push(
      `- Meeting minutes: ${count(c.meetingMinutes.total, 'record')}` +
        `${c.meetingMinutes.latestAt !== null ? `, latest ${formatDate(c.meetingMinutes.latestAt)}` : ', no usable meeting date'}; ` +
        `${c.meetingMinutes.itemsPastRequiredDate} recorded action item(s) past their required date.`
    );
  }

  out.push('');
  out.push('PHASES (counts only; a task tagged to two phases counts in both)');
  if (sourceFailed(overview, 'tasks') && sourceFailed(overview, 'deliverables')) {
    out.push('- UNKNOWN — neither source for phase information could be read.');
  } else if (overview.phases.length === 0) {
    out.push(
      '- No phase information is recorded: no task carries a `phase:` tag and no deliverable has a phase.'
    );
  } else {
    for (const phase of overview.phases) out.push(phaseLine(phase));
  }

  out.push('');
  out.push('OUTSTANDING MILESTONES (design-coordination gates)');
  if (sourceFailed(overview, 'coordination_milestones')) {
    out.push('- UNKNOWN — the coordination-gate register could not be read.');
  } else {
    const outstanding = overview.milestones.filter(
      (m) => !['passed', 'closed'].includes((m.status ?? '').toLowerCase())
    );
    const closed = overview.milestones.length - outstanding.length;
    const lines = outstanding.map(milestoneLine);
    out.push(...listOrNone(lines, outstanding.length, MAX_MILESTONES, '- None recorded as outstanding.'));
    if (closed > 0) out.push(`(${closed} gate(s) already passed/closed are not listed.)`);
  }

  out.push('');
  out.push('OUTSTANDING DELIVERABLES (Afurðir)');
  if (sourceFailed(overview, 'deliverables')) {
    out.push('- UNKNOWN — the deliverables register could not be read.');
  } else {
    const lines = overview.outstandingDeliverables.map((d) =>
      itemLine(
        d,
        [
          overview.phases.find((phase) => phase.evidence.some((e) => e.id === d.id))?.name
            ? `phase ${
                overview.phases.find((phase) => phase.evidence.some((e) => e.id === d.id))?.name
              }`
            : 'phase not recorded',
        ].join(', ')
      )
    );
    out.push(
      ...listOrNone(
        lines,
        overview.outstandingDeliverables.length,
        MAX_DELIVERABLES,
        '- None recorded as open.'
      )
    );
  }

  out.push('');
  out.push('OVERDUE');
  let anyOverdue = false;
  const pushOverdue = (label: string, items: OverviewItem[], render: (i: OverviewItem) => string) => {
    if (items.length === 0) return;
    anyOverdue = true;
    out.push(`${label} (${items.length}):`);
    out.push(...listOrNone(items.map(render), items.length, MAX_OVERDUE, ''));
  };
  pushOverdue('Tasks', overview.overdue.tasks, (i) => itemLine(i));
  pushOverdue('Deliverables', overview.overdue.deliverables, (i) => itemLine(i));
  pushOverdue('Risks', overview.overdue.risks, (i) => riskLine(i as RiskItem));
  pushOverdue('RFIs', overview.overdue.rfis, (i) => itemLine(i));
  pushOverdue('Change orders', overview.overdue.changeOrders, (i) => itemLine(i));
  pushOverdue('Coordination', overview.overdue.coordination, (i) => itemLine(i));
  if (!anyOverdue) {
    if (
      sourceFailed(overview, 'tasks') ||
      sourceFailed(overview, 'deliverables') ||
      sourceFailed(overview, 'rfis') ||
      sourceFailed(overview, 'risks') ||
      sourceFailed(overview, 'change_orders') ||
      sourceFailed(overview, 'coordination_milestones')
    ) {
      out.push('- None in the sources that could be read; a failed source is UNKNOWN, not empty.');
    } else {
      out.push('- None in the records read.');
    }
  }

  out.push('');
  out.push('BLOCKED (unfinished dependency, explicit blocked status, or a linked open decision)');
  if (sourceFailed(overview, 'tasks')) {
    out.push('- UNKNOWN — the tasks register could not be read.');
  } else {
    out.push(
      ...listOrNone(
        overview.blockedTasks.map(blockedLine),
        overview.blockedTasks.length,
        MAX_BLOCKED,
        '- None recorded as blocked.'
      )
    );
  }

  out.push('');
  out.push('AT RISK (open risk register; application score bands)');
  if (sourceFailed(overview, 'risks')) {
    out.push('- UNKNOWN — the risk register could not be read.');
  } else if (overview.atRisk.length === 0) {
    out.push(
      `- No open risk is recorded. ${count(c.risks.total, 'risk')} recorded in total; this is the register, not a claim that the project has no risk.`
    );
  } else {
    out.push(
      ...listOrNone(
        overview.atRisk.map(riskLine),
        overview.atRisk.length,
        MAX_RISKS,
        '- None recorded as open.'
      )
    );
  }

  out.push('');
  out.push('DECISIONS & RFIs REQUIRING ATTENTION');
  if (overview.decisions.length === 0) {
    if (
      sourceFailed(overview, 'rfis') ||
      sourceFailed(overview, 'change_orders') ||
      sourceFailed(overview, 'coordination_interfaces') ||
      sourceFailed(overview, 'meeting_minutes')
    ) {
      out.push('- None in the sources that could be read; a failed source is UNKNOWN, not empty.');
    } else {
      out.push('- None recorded as outstanding.');
    }
  } else {
    out.push(
      ...listOrNone(
        overview.decisions.map(decisionLine),
        overview.decisions.length,
        MAX_DECISIONS,
        '- None recorded as outstanding.'
      )
    );
  }

  out.push('');
  out.push('CHANGES SINCE THE PREVIOUS REVIEW');
  out.push(changeSummary(overview.changesSince));
  if (overview.changesSince.items.length > 0) {
    out.push(
      ...overview.changesSince.items.slice(0, MAX_CHANGES).map((change) => changeLine(change))
    );
    if (overview.changesSince.total > MAX_CHANGES) {
      out.push(`… and ${overview.changesSince.total - MAX_CHANGES} more changed record(s).`);
    }
  }

  out.push('');
  out.push('PRIORITIES — deterministic calculation (application rule; suggestions, not facts and not changes)');
  if (overview.nextLook.length === 0) {
    out.push('- No item reached the priority rule.');
  } else {
    out.push(...overview.nextLook.slice(0, MAX_NEXT).map(nextLine));
    if (overview.nextLook.length > MAX_NEXT) {
      out.push(`… and ${overview.nextLook.length - MAX_NEXT} more computed priorit(ies).`);
    }
  }

  out.push('');
  out.push('RECOMMENDATIONS — AI suggestions (not computed from project records)');
  out.push(
    '- None on this answer. The deterministic overview is shown without unchecked model commentary; ' +
      'the PRIORITIES above are the application\'s computed suggestions.'
  );

  out.push('');
  out.push('DATA CONFLICTS AND WARNINGS');
  const conflictWarnings = overview.dataWarnings.filter(
    (w) => w.severity === 'conflict' || w.severity === 'warning'
  );
  if (conflictWarnings.length === 0) {
    out.push('- None detected in the records read.');
  } else {
    for (const warning of conflictWarnings.slice(0, MAX_WARNINGS)) {
      const ids = warning.evidence.length ? ` ${warning.evidence.map(idSuffix).join(' ')}` : '';
      out.push(`- [${warning.code}] ${warning.message}${ids}`);
    }
    if (conflictWarnings.length > MAX_WARNINGS) {
      out.push(`… and ${conflictWarnings.length - MAX_WARNINGS} more warning(s).`);
    }
  }
  if (overview.dataWarningsTruncated) {
    out.push(
      `The warning list was truncated at ${overview.dataWarnings.length} entries; more conflicts may exist.`
    );
  }

  out.push('');
  out.push('UNKNOWN — missing or unverified information');
  if (overview.unknowns.length === 0) {
    out.push('- None recorded.');
  } else {
    for (const unknown of overview.unknowns) out.push(`- ${unknown}`);
  }

  out.push('');
  out.push('SOURCES');
  out.push(`Read: ${overview.coverage.read.join(', ') || 'none'}.`);
  if (overview.coverage.failed.length > 0) {
    out.push(
      `FAILED: ${overview.coverage.failed
        .map((f) => `${f.source} (${f.error})`)
        .join(', ')}. A failed source is UNKNOWN, not empty.`
    );
  }
  const foreign = Object.entries(overview.coverage.foreignRowsDropped).filter(([, n]) => (n ?? 0) > 0);
  if (foreign.length > 0) {
    out.push(
      `Ignored cross-project rows: ${foreign.map(([source, n]) => `${source}=${n}`).join(', ')}.`
    );
  }

  return out.join('\n');
}
