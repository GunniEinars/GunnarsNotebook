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
 *
 * LOCALIZATION — every string here is APPLICATION-AUTHORED, so it follows the
 * reply language (see outputLanguage.ts). English is the source language and is
 * byte-identical to the pre-localization output. Data is never translated:
 * project/task/risk titles, register numbers, meeting text, owner names and
 * quoted subjects are interpolated verbatim.
 */

import { formatCurrency } from '../currencyFormat';
import { formatDate, formatDateTime } from '../dateFormat';
import { encodeEvidenceValue } from '../evidence/serialize';
import { renderProjectReviewSections } from './renderReview';
import { counted, dt, translate } from '../deterministicText';
import type { OutputLanguage } from '../outputLanguage';
import type {
  BlockedTaskItem,
  BriefingCommitment,
  BriefingCommunication,
  BriefingMailboxState,
  BriefingNote,
  ChangeSummary,
  DecisionItem,
  EvidenceRef,
  MilestoneItem,
  NextLookItem,
  OverviewItem,
  PhaseRollup,
  ProjectBriefing,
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

type L = OutputLanguage;

function date(language: L, timestamp: number | null): string {
  return timestamp === null ? dt(language, 'noDate') : formatDate(timestamp);
}

function withPeriod(sentence: string): string {
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

function idSuffix(language: L, evidence: EvidenceRef): string {
  return dt(language, 'idSuffix', { id: evidence.id });
}

function sourceFailed(overview: ProjectOverview, source: string): boolean {
  return overview.coverage.failed.some((f) => f.source === source);
}

function listOrNone(
  language: L,
  lines: string[],
  total: number,
  cap: number,
  none: string
): string[] {
  if (total === 0) return [none];
  const out = lines.slice(0, cap);
  if (total > cap) out.push(dt(language, 'moreItems', { n: total - cap }));
  return out;
}

function phaseLine(language: L, phase: PhaseRollup): string {
  const taskBits: string[] = [];
  if (phase.taskCount > 0) {
    taskBits.push(
      dt(language, 'phaseTasks', {
        assets: counted(language, phase.taskCount, 'unitTaskOne', 'unitTaskOther'),
        done: phase.completedTaskCount,
        open: phase.openTaskCount,
        overdue: phase.overdueTaskCount
          ? dt(language, 'phaseTaskOverdue', { n: phase.overdueTaskCount })
          : '',
        missing: phase.missingTaskDueCount
          ? dt(language, 'phaseTaskMissingDue', { n: phase.missingTaskDueCount })
          : '',
      })
    );
  }
  const deliverableBits: string[] = [];
  if (phase.deliverableCount > 0) {
    const approved = Math.max(0, Math.min(phase.approvedDeliverableCount, phase.deliveredCount));
    const deliveredOnly = phase.deliveredCount - approved;
    deliverableBits.push(
      dt(language, 'phaseDeliverables', {
        assets: counted(language, phase.deliverableCount, 'unitDeliverableOne', 'unitDeliverableOther'),
        delivered: deliveredOnly,
        approved,
        open: phase.openDeliverableCount,
        overdue: phase.overdueDeliverableCount
          ? dt(language, 'phaseDelivOverdue', { n: phase.overdueDeliverableCount })
          : '',
        missing: phase.missingDeliverableDueCount
          ? dt(language, 'phaseDelivMissingDue', { n: phase.missingDeliverableDueCount })
          : '',
      })
    );
  }
  const parts = [...taskBits, ...deliverableBits];
  if (parts.length === 0) parts.push(dt(language, 'phaseNoRecords'));
  return dt(language, 'phaseLine', {
    name: phase.name,
    state: phase.state,
    parts: parts.join('; '),
    due:
      phase.nextDueAt !== null
        ? dt(language, 'phaseEarliestDue', { date: formatDate(phase.nextDueAt) })
        : dt(language, 'phaseNoDue'),
  });
}

function itemLine(language: L, item: OverviewItem, extra?: string): string {
  const bits: string[] = [];
  bits.push(`[${item.status ?? dt(language, 'noStatus')}]`);
  bits.push(item.label);
  bits.push(
    item.dueAt !== null
      ? dt(language, 'itemDue', { date: formatDate(item.dueAt) })
      : dt(language, 'itemNoDue')
  );
  // A KNOWN owner is a fact from the row; a missing one is UNKNOWN. Only a
  // register that actually carries the field is rendered — never an inferred
  // responsibility, and never a deliverable's owner id presented as a name.
  if (item.ownerField) {
    bits.push(
      dt(language, 'itemOwner', {
        field: ownerFieldLabel(language, item.ownerField),
        owner: String(item.owner ?? '').trim() || dt(language, 'unknownUpper'),
      })
    );
  }
  if (item.overdue) bits.push(dt(language, 'itemOverdue'));
  if (extra) bits.push(extra);
  return dt(language, 'itemLine', { bits: bits.join(' — '), id: item.evidence.id });
}

function ownerFieldLabel(language: L, field: NonNullable<OverviewItem['ownerField']>): string {
  if (language === 'en') return field;
  const key: Record<NonNullable<OverviewItem['ownerField']>, string> = {
    assignee: 'ownerFieldAssignee',
    owner: 'ownerFieldOwner',
    'assigned to': 'ownerFieldAssignedTo',
    'action owner': 'ownerFieldActionOwner',
  };
  return dt(language, key[field]);
}

function riskLevelLabel(language: L, level: string): string {
  if (language === 'en') return level;
  const key: Record<string, string> = {
    critical: 'riskLevelCritical',
    high: 'riskLevelHigh',
    medium: 'riskLevelMedium',
    low: 'riskLevelLow',
  };
  return key[level] ? dt(language, key[level]) : level;
}

function milestoneLine(language: L, milestone: MilestoneItem): string {
  return itemLine(
    language,
    milestone,
    milestone.unknownStatus ? dt(language, 'extraUnrecognisedStatus') : undefined
  );
}

function riskLine(language: L, risk: RiskItem): string {
  return itemLine(
    language,
    risk,
    dt(language, 'riskDetail', {
      level: riskLevelLabel(language, risk.level),
      score: risk.score,
      unknown: risk.unknownStatus ? dt(language, 'riskUnknownStatus') : '',
    })
  );
}

function blockedLine(language: L, task: BlockedTaskItem): string {
  const reasons = task.blockedBy.map((reason) => {
    const overdue = reason.overdue ? dt(language, 'blockedOverdueSuffix') : '';
    const vars = { label: reason.label, overdue, id: reason.id };
    switch (reason.kind) {
      case 'task':
        return dt(language, 'blockedReasonTask', vars);
      case 'rfi':
        return dt(language, 'blockedReasonRfi', vars);
      case 'risk':
        return dt(language, 'blockedReasonRisk', vars);
      case 'change_order':
        return dt(language, 'blockedReasonChangeOrder', vars);
      case 'coordination_interface':
        return dt(language, 'blockedReasonCoordination', vars);
    }
  });
  if (task.missingDependencyIds.length > 0) {
    // Identifier-only: the dependency ids belong to a row this app could not
    // resolve inside THIS project, and printing them would disclose an
    // unrelated identifier. The count is enough to act on.
    reasons.push(
      dt(language, task.missingDependencyIds.length === 1 ? 'blockedMissingDepOne' : 'blockedMissingDepOther', {
        n: task.missingDependencyIds.length,
      })
    );
  }
  if (reasons.length === 0) reasons.push(dt(language, 'blockedNoneRecorded'));
  return itemLine(language, task, dt(language, 'blockedBy', { reasons: reasons.join('; ') }));
}

function decisionKindLabel(language: L, kind: DecisionItem['kind']): string {
  if (language === 'en') return kind.replace(/_/g, ' ');
  const key: Record<DecisionItem['kind'], string> = {
    rfi_awaiting: 'decisionRfiAwaiting',
    rfi_close_out: 'decisionRfiCloseOut',
    change_order: 'decisionChangeOrder',
    coordination_interface: 'decisionCoordinationInterface',
    meeting_action: 'decisionMeetingAction',
  };
  return dt(language, key[kind]);
}

function decisionLine(language: L, decision: DecisionItem): string {
  return itemLine(language, decision, decisionKindLabel(language, decision.kind));
}

function sourceWord(language: L, source: string): string {
  if (language === 'en') return source.replace(/_/g, ' ');
  const key: Record<string, string> = {
    project: 'sourceProject',
    tasks: 'sourceTasks',
    deliverables: 'sourceDeliverables',
    risks: 'sourceRisks',
    rfis: 'sourceRfis',
    change_orders: 'sourceChangeOrders',
    meeting_minutes: 'sourceMeetingMinutes',
    coordination_milestones: 'sourceCoordinationMilestones',
    coordination_interfaces: 'sourceCoordinationInterfaces',
    entity_links: 'sourceEntityLinks',
    commitments: 'sourceCommitments',
    communications: 'sourceCommunications',
  };
  return key[source] ? dt(language, key[source]) : source.replace(/_/g, ' ');
}

function changeTypeLabel(language: L, changeType: string): string {
  if (language === 'en') return changeType;
  const key: Record<string, string> = {
    created: 'changeTypeCreated',
    updated: 'changeTypeUpdated',
  };
  return key[changeType] ? dt(language, key[changeType]) : changeType;
}

function changeLine(
  language: L,
  change: {
    source: string;
    label: string;
    at: number;
    changeType: string;
    id: string;
  }
): string {
  return dt(language, 'changeLine', {
    source: sourceWord(language, change.source),
    label: change.label,
    type: changeTypeLabel(language, change.changeType),
    at: formatDateTime(change.at),
    id: change.id,
  });
}

function changeSummary(language: L, change: ChangeSummary): string {
  if (change.mode === 'none') {
    return dt(language, 'changeNoBaseline');
  }
  const basis =
    change.mode === 'recorded'
      ? dt(language, 'changeBasisRecorded', {
          at:
            change.baselineAt !== null
              ? formatDateTime(change.baselineAt)
              : dt(language, 'unknownTime'),
        })
      : dt(language, 'changeBasisExplicit', {
          at:
            change.baselineAt !== null
              ? formatDateTime(change.baselineAt)
              : dt(language, 'unknown'),
        });
  if (change.total === 0) {
    return dt(language, 'changeNone', { basis });
  }
  const bySource = Object.entries(change.bySource)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([source, n]) => toCount(language, n ?? 0, source))
    .join(', ');
  const listed =
    change.items.length < change.total
      ? dt(language, 'changeListed', { shown: change.items.length, total: change.total })
      : '';
  return dt(language, 'changeSome', {
    n: change.total,
    basis,
    bySource: bySource ? dt(language, 'changeBySource', { list: bySource }) : '',
    listed,
  });
}

function toCount(language: L, n: number, source: string): string {
  if (language === 'en') {
    // Pre-localization wording, preserved byte-for-byte.
    const label = source.replace(/_/g, ' ');
    const singular = label.endsWith('s') ? label.slice(0, -1) : label;
    return `${n} ${n === 1 ? singular : label}`;
  }
  const key: Record<string, [string, string]> = {
    tasks: ['unitTaskOne', 'unitTaskOther'],
    deliverables: ['unitDeliverableOne', 'unitDeliverableOther'],
    risks: ['unitRiskOne', 'unitRiskOther'],
    rfis: ['unitRfiOne', 'unitRfiOther'],
    change_orders: ['unitChangeOrderOne', 'unitChangeOrderOther'],
    meeting_minutes: ['unitMinutesOne', 'unitMinutesOther'],
    coordination_milestones: ['unitGateOne', 'unitGateOther'],
    coordination_interfaces: ['unitInterfaceOne', 'unitInterfaceOther'],
    entity_links: ['unitLinkOne', 'unitLinkOther'],
    project: ['unitProjectOne', 'unitProjectOther'],
    commitments: ['unitCommitmentOne', 'unitCommitmentOther'],
    communications: ['unitCommunicationOne', 'unitCommunicationOther'],
  };
  const pair = key[source] ?? ['unitRecordOne', 'unitRecordOther'];
  return counted(language, n, pair[0], pair[1]);
}

function nextLine(language: L, item: NextLookItem, index: number): string {
  const ids = item.evidence.length > 0 ? ` — ${item.evidence.map((e) => idSuffix(language, e)).join(' ')}` : '';
  return dt(language, 'nextLine', {
    n: index + 1,
    label: item.label,
    detail: item.detail,
    due: item.dueAt !== null ? dt(language, 'nextDue', { date: date(language, item.dueAt) }) : '',
    ids,
  });
}

// ── Briefing extras (present ONLY in briefing mode) ─────────────────────────

function commitmentStatusLabel(language: L, commitment: BriefingCommitment): string {
  // P1-03 — the runtime-aware label wins. Without this, an Icelandic briefing
  // ignored `statusLabel` entirely and rendered a saved Mission as "Bíður".
  if (commitment.activation === 'delivery-unconfirmed') {
    return dt(language, 'commitmentStatusDeliveryUnconfirmed');
  }
  if (commitment.activation === 'paused') {
    return dt(language, 'commitmentStatusPaused');
  }
  if (commitment.activation === 'saved') {
    if (commitment.dormancyReason === 'project-parked') {
      return dt(language, 'commitmentStatusParked');
    }
    if (commitment.dormancyReason === 'project-state-unknown') {
      return dt(language, 'commitmentStatusUnknown');
    }
    if (commitment.dormancyReason === 'loop-paused') {
      return dt(language, 'commitmentStatusPaused');
    }
    return dt(language, 'commitmentStatusSaved');
  }
  // A Mission's visible status is its OUTCOME, not the lifecycle word `pending`.
  if (language !== 'en' && commitment.missionStatusLabel) {
    return localizedMissionOutcome(language, commitment.missionStatusLabel) ?? commitment.statusLabel;
  }
  if (language === 'en') return commitment.statusLabel;
  const status = commitment.status.toLowerCase();
  const key: Record<string, string> = {
    pending: 'commitmentStatusPending',
    watching: 'commitmentStatusWatching',
    fired: 'commitmentStatusFired',
    done: 'commitmentStatusDone',
    completed: 'commitmentStatusCompleted',
    cancelled: 'commitmentStatusCancelled',
    expired: 'commitmentStatusExpired',
    failed: 'commitmentStatusFailed',
    paused: 'commitmentStatusPaused',
  };
  return key[status] ? dt(language, key[status]) : commitment.statusLabel;
}

function commitmentKindLabel(language: L, commitment: BriefingCommitment): string {
  if (language === 'en') return commitment.kindLabel;
  const kind = commitment.kind.toLowerCase();
  const key: Record<string, string> = {
    reminder: 'commitmentKindReminder',
    followup: 'commitmentKindFollowup',
    follow_up: 'commitmentKindFollowup',
    task_followup: 'commitmentKindTaskFollowup',
    condition: 'commitmentKindCondition',
    mission: 'commitmentKindMission',
  };
  return key[kind] ? dt(language, key[kind]) : commitment.kindLabel;
}

function commitmentConditionLabel(language: L, commitment: BriefingCommitment): string {
  if (language === 'en') return commitment.conditionLabel;
  const key: Record<string, string> = {
    always: 'conditionAlways',
    task_open: 'conditionTaskOpen',
    rfi_unanswered: 'conditionRfiUnanswered',
    deliverable_not_issued: 'conditionDeliverableNotIssued',
  };
  return key[commitment.conditionType] ? dt(language, key[commitment.conditionType]) : commitment.conditionLabel;
}

function localizedMissionOutcome(language: L, label: string | null): string | null {
  if (!label || language === 'en') return label;
  const key: Record<string, string> = {
    Monitoring: 'missionOutcomeMonitoring',
    'Needs your attention': 'missionOutcomeNeedsAttention',
    Completed: 'missionOutcomeCompleted',
    Blocked: 'missionOutcomeBlocked',
  };
  return key[label] ? dt(language, key[label]) : label;
}

function commitmentLine(language: L, commitment: BriefingCommitment): string {
  const schedule =
    commitment.scheduledAt === null
      ? dt(language, 'commitmentNoScheduled')
      : commitment.scheduledIsEvaluation
        ? dt(language, 'commitmentEvaluation', { at: formatDateTime(commitment.scheduledAt) })
        : dt(language, 'commitmentScheduled', { at: formatDateTime(commitment.scheduledAt) });
  const statusLabel = commitmentStatusLabel(language, commitment);
  const missionOutcome = localizedMissionOutcome(language, commitment.missionStatusLabel);
  const bits = [
    `[${statusLabel}${
      commitment.status ? dt(language, 'commitmentPersistedStatus', { status: commitment.status }) : ''
    }]`,
    commitment.title,
    schedule,
    commitmentConditionLabel(language, commitment),
    commitmentKindLabel(language, commitment),
  ];
  if (missionOutcome && missionOutcome !== statusLabel) {
    bits.push(
      dt(language, 'commitmentMissionOutcome', {
        label: missionOutcome,
      })
    );
  }
  if (commitment.recurrenceLabel) bits.push(commitment.recurrenceLabel);
  return dt(language, 'itemLine', { bits: bits.join(' — '), id: commitment.id });
}

function senderLine(language: L, communication: BriefingCommunication): string {
  const name = communication.senderName;
  const email = communication.senderEmail;
  if (name && email && name.toLowerCase() !== email.toLowerCase()) return `${name} <${email}>`;
  return name || email || dt(language, 'senderUnknown');
}

function analysisLine(language: L, communication: BriefingCommunication): string {
  if (communication.analysisStored) {
    return (
      dt(language, 'analysisStored') +
      (communication.analysisAt !== null
        ? dt(language, 'analysisAt', { at: formatDateTime(communication.analysisAt) })
        : '')
    );
  }
  switch (communication.analysisState) {
    case 'pending':
      return dt(language, 'analysisPending');
    case 'failed':
      return dt(language, 'analysisFailed');
    case 'skipped':
      return dt(language, 'analysisSkipped');
    case 'analyzed':
      return dt(language, 'analysisNoText');
    default:
      return communication.analysisState
        ? dt(language, 'analysisOther', { state: communication.analysisState })
        : dt(language, 'analysisNotRecorded');
  }
}

function communicationLine(language: L, communication: BriefingCommunication): string {
  return (
    dt(language, 'communicationLine', {
      at:
        communication.timestamp > 0
          ? formatDateTime(communication.timestamp)
          : dt(language, 'timeUnknown'),
      kind: communicationKindLabel(language, communication.kind),
      sender: senderLine(language, communication),
      subject: communication.subject,
      analysis: analysisLine(language, communication),
      id: communication.id,
    })
  );
}

function communicationKindLabel(language: L, kind: string): string {
  if (language === 'en') return kind || 'communication';
  const key: Record<string, string> = {
    email: 'communicationKindEmail',
    meeting: 'communicationKindMeeting',
  };
  return kind && key[kind] ? dt(language, key[kind]) : kind || dt(language, 'communicationKindDefault');
}

function mailboxLines(language: L, mailbox: BriefingMailboxState): string[] {
  const attempt =
    mailbox.lastAttemptAt !== null
      ? formatDateTime(mailbox.lastAttemptAt)
      : dt(language, 'noRecordedAttempt');
  switch (mailbox.state) {
    case 'never_read':
      return [dt(language, 'mailboxNeverRead')];
    case 'read_ok':
      return [
        dt(language, 'mailboxReadOk', { attempt }) +
          (mailbox.lastSuccessfulSyncAt !== null
            ? dt(language, 'mailboxCursor', {
                at: formatDateTime(mailbox.lastSuccessfulSyncAt),
              })
            : ''),
        dt(language, 'mailboxGlobalNote'),
      ];
    case 'read_failed':
      return [
        dt(language, 'mailboxReadFailed', {
          attempt,
          reason: mailbox.reason ? dt(language, 'mailboxReason', { reason: mailbox.reason }) : '',
        }),
        dt(language, 'mailboxFailedNot'),
      ];
    case 'unknown':
      return [
        dt(language, 'mailboxUnknown', {
          cursor:
            mailbox.lastSuccessfulSyncAt !== null
              ? dt(language, 'mailboxUnknownCursor', {
                  at: formatDateTime(mailbox.lastSuccessfulSyncAt),
                })
              : '',
        }),
      ];
  }
}

function briefingCommitmentSection(language: L, briefing: ProjectBriefing): string[] {
  const out: string[] = ['', dt(language, 'hdrCommitments')];
  if (briefing.sources.commitments.state === 'failed') {
    out.push(
      dt(language, 'commitsFailed', {
        error: briefing.sources.commitments.error ?? dt(language, 'noReasonRecorded'),
      })
    );
    return out;
  }
  if (briefing.foreignCommitmentsDropped > 0) {
    out.push(dt(language, 'commitsForeign', { n: briefing.foreignCommitmentsDropped }));
  }
  if (briefing.commitments.length === 0) {
    out.push(dt(language, 'commitsNone'));
  } else {
    out.push(...briefing.commitments.slice(0, 12).map((c) => commitmentLine(language, c)));
    if (briefing.commitments.length > 12) {
      out.push(dt(language, 'commitsMore', { n: briefing.commitments.length - 12 }));
    }
  }
  out.push(dt(language, 'commitsNote'));
  return out;
}

function briefingCorrespondenceSection(language: L, briefing: ProjectBriefing): string[] {
  const out: string[] = ['', dt(language, 'hdrCorrespondence')];
  if (briefing.sources.communications.state === 'failed') {
    out.push(
      dt(language, 'corrFailed', {
        error: briefing.sources.communications.error ?? dt(language, 'noReasonRecorded'),
      })
    );
  } else {
    if (briefing.foreignCommunicationsDropped > 0) {
      out.push(dt(language, 'corrForeign', { n: briefing.foreignCommunicationsDropped }));
    }
    if (briefing.communications.length === 0) {
      if (briefing.sources.mailbox.state === 'read_ok') {
        out.push(dt(language, 'corrNoneOk'));
      } else {
        out.push(dt(language, 'corrNoneUnknown'));
      }
    } else {
      out.push(...briefing.communications.map((c) => communicationLine(language, c)));
    }
    out.push(dt(language, 'corrNote'));
  }
  out.push(...mailboxLines(language, briefing.sources.mailbox));
  if (briefing.sources.mailbox.catchUpIncompleteAt !== null) {
    out.push(
      dt(language, 'catchUpIncomplete', {
        at: formatDateTime(briefing.sources.mailbox.catchUpIncompleteAt),
        reason: briefing.sources.mailbox.catchUpIncompleteReason
          ? dt(language, 'catchUpReason', {
              reason: briefing.sources.mailbox.catchUpIncompleteReason,
            })
          : '',
      })
    );
  }
  return out;
}

/** One saved note, its own title and bounded excerpt, never a fabricated status. */
function briefingNoteLine(language: L, note: BriefingNote): string {
  const title = encodeEvidenceValue(note.title, 160) || dt(language, 'noteUntitled');
  const excerpt = note.excerpt ? ` — ${encodeEvidenceValue(note.excerpt, 260)}` : '';
  const at = note.updatedAt !== null ? ` — ${formatDate(note.updatedAt)}` : '';
  return dt(language, 'noteLine', { title, excerpt, at, id: note.id });
}

/**
 * RECORDED DECISIONS — PROJECT NOTES.
 *
 * A decision in ONE ATLAS is a project NOTE, not a formal approval. This
 * section lists ONLY notes whose title carries the conservative decision
 * marker; ordinary notes are counted and explicitly not presented as
 * decisions. The empty state says the note record is empty, never that no
 * decision was made.
 */
function briefingNotesSection(language: L, briefing: ProjectBriefing): string[] {
  const out: string[] = ['', dt(language, 'hdrRecordedDecisions')];
  if (briefing.sources.notes?.state === 'failed') {
    out.push(
      dt(language, 'notesFailed', {
        error: briefing.sources.notes.error ?? dt(language, 'noReasonRecorded'),
      })
    );
    return out;
  }
  if (briefing.sources.notes === undefined) {
    // A hand-built briefing that predates the note read. Say the record was
    // not read rather than implying it holds no decision.
    out.push(dt(language, 'notesNotRead'));
    return out;
  }
  if ((briefing.foreignNotesDropped ?? 0) > 0) {
    out.push(dt(language, 'notesForeign', { n: briefing.foreignNotesDropped }));
  }
  const decisions = (briefing.notes ?? []).filter((note) => note.decision);
  if (decisions.length === 0) {
    out.push(dt(language, 'notesRecordedNone'));
  } else {
    out.push(...decisions.slice(0, 12).map((note) => briefingNoteLine(language, note)));
    // Count from the FULL read, not the bounded list, so a project with more
    // than the cap cannot report a smaller remainder than it has.
    const totalDecisions = briefing.decisionNotesTotal ?? decisions.length;
    if (totalDecisions > 12) {
      out.push(dt(language, 'notesRecordedMore', { n: totalDecisions - 12 }));
    }
  }
  if ((briefing.notesOtherCount ?? 0) > 0) {
    out.push(dt(language, 'notesOtherNotDecisions', { n: briefing.notesOtherCount }));
  }
  out.push(dt(language, 'notesRecordedNote'));
  return out;
}

function briefingRecencySection(language: L, briefing: ProjectBriefing): string[] {
  const recency = briefing.recency;
  const out: string[] = ['', dt(language, 'hdrRecency', { days: recency.windowDays })];
  if (recency.baselineMode === 'none') {
    out.push(dt(language, 'recencyFirst'));
  } else {
    const basis =
      recency.baselineAt !== null
        ? formatDateTime(recency.baselineAt)
        : dt(language, 'unknownTime');
    out.push(
      dt(language, 'recencyChanges', {
        basis:
          recency.baselineMode === 'recorded'
            ? dt(language, 'recencyBasisRecorded')
            : dt(language, 'recencyBasisExplicit'),
        at: basis,
        n: recency.changesSinceBaseline ?? 0,
      })
    );
  }
  out.push(
    dt(language, 'recencyCreated', {
      days: recency.windowDays,
      n: recency.createdInWindow,
      total: recency.totalRows,
    })
  );
  out.push(
    dt(language, 'recencyUpdated', {
      days: recency.windowDays,
      n: recency.updatedInWindow,
      total: recency.totalRows,
    })
  );
  if (recency.withoutTimestamps > 0) {
    out.push(dt(language, 'recencyNoTimestamps', { n: recency.withoutTimestamps }));
  }
  if (recency.createdInWindow === 0 && recency.updatedInWindow === 0) {
    out.push(dt(language, 'recencyNoChange'));
  }
  return out;
}

function briefingSourceLine(language: L, briefing: ProjectBriefing): string {
  const status = (
    source: { state: string; error?: string },
    readLabel: string
  ): string =>
    source.state === 'failed'
      ? dt(language, 'sourceFailedWith', {
          error: source.error ?? dt(language, 'noReasonRecorded'),
        })
      : readLabel;
  const commitments = status(briefing.sources.commitments, dt(language, 'sourceRead'));
  const communications = status(briefing.sources.communications, dt(language, 'sourceRead'));
  const mailbox =
    briefing.sources.mailboxState.state === 'failed'
      ? dt(language, 'sourceFailedWith', {
          error: briefing.sources.mailboxState.error ?? dt(language, 'noReasonRecorded'),
        })
      : dt(language, 'sourceMailboxRead', { state: briefing.sources.mailbox.state });
  const notes =
    briefing.sources.notes === undefined
      ? dt(language, 'sourceNotRead')
      : status(briefing.sources.notes, dt(language, 'sourceRead'));
  return dt(language, 'briefingSources', { commitments, communications, mailbox, notes });
}

function projectStatusLabel(language: L, status: string): string {
  if (language === 'en' || !status) return status;
  const key: Record<string, string> = {
    planning: 'project:projectStatusPlanning',
    active: 'project:projectStatusActive',
    on_hold: 'project:projectStatusOnHold',
    completed: 'project:projectStatusCompleted',
    archived: 'project:projectStatusArchived',
    cancelled: 'project:projectStatusCancelled',
  };
  return key[status] ? translate(language, key[status]) : status;
}

function lifecycleLabel(language: L, lifecycle: string): string {
  if (language === 'en' || !lifecycle) return lifecycle;
  const key: Record<string, string> = {
    active: 'lifecycleActive',
    frozen: 'lifecycleFrozen',
    closed: 'lifecycleClosed',
    unknown: 'lifecycleUnknown',
  };
  return key[lifecycle] ? dt(language, key[lifecycle]) : lifecycle;
}

export function renderProjectOverview(
  overview: ProjectOverview,
  language: L = 'en'
): string {
  const p = overview.project;
  const c = overview.counts;
  const out: string[] = [];

  out.push(dt(language, 'factsHeader'));
  out.push(
    dt(language, 'projectLine', {
      name: p.name,
      number: p.projectNr ? ` (${p.projectNr})` : '',
      id: p.id,
    })
  );
  out.push(
    dt(language, 'statusLine', {
      status: projectStatusLabel(language, p.status) || dt(language, 'notRecordedUpper'),
      statusNote: p.statusKnown ? '' : dt(language, 'statusUnrecognisedOrMissing'),
      lifecycle: lifecycleLabel(language, p.lifecycle),
      lifecycleNote: p.lifecycleKnown ? '' : dt(language, 'statusUnrecognised'),
      start: p.startDate !== null ? formatDate(p.startDate) : dt(language, 'notRecorded'),
      end: p.endDate !== null ? formatDate(p.endDate) : dt(language, 'notRecordedUpper'),
      budget: p.budget !== null ? formatCurrency(p.budget) : dt(language, 'notRecordedUpper'),
    })
  );
  if (p.operatingProfile) {
    const bits = [
      p.operatingProfile.contractType
        ? dt(language, 'profileContract', { value: p.operatingProfile.contractType })
        : '',
      p.operatingProfile.clientDisposition
        ? dt(language, 'profileClient', { value: p.operatingProfile.clientDisposition })
        : '',
      p.operatingProfile.currentPhase
        ? dt(language, 'profilePhase', { value: p.operatingProfile.currentPhase })
        : '',
    ].filter(Boolean);
    if (bits.length > 0) out.push(dt(language, 'profileLine', { bits: bits.join('; ') }));
  }
  out.push(dt(language, 'noCompletion'));

  out.push('');
  out.push(dt(language, 'countsHeader'));
  if (sourceFailed(overview, 'tasks')) {
    out.push(dt(language, 'sourceUnknownTasks'));
  } else {
    out.push(
      dt(language, 'countsTasks', {
        total: counted(language, c.tasks.total, 'unitTaskOne', 'unitTaskOther'),
        open: c.tasks.open,
        completed: c.tasks.completed,
        archived: c.tasks.archived,
        overdue: c.tasks.overdue,
        blocked: c.tasks.blocked,
        missingDue: c.tasks.missingDueDate,
        missingAssignee: c.tasks.missingAssignee,
      })
    );
  }
  if (sourceFailed(overview, 'deliverables')) {
    out.push(dt(language, 'sourceUnknownDeliverables'));
  } else {
    out.push(
      dt(language, 'countsDeliverables', {
        total: counted(language, c.deliverables.total, 'unitDeliverableOne', 'unitDeliverableOther'),
        open: c.deliverables.open,
        delivered: c.deliverables.delivered,
        approved: c.deliverables.approved,
        cancelled: c.deliverables.cancelled,
        overdue: c.deliverables.overdue,
        missingDue: c.deliverables.missingDueDate,
      })
    );
  }
  if (sourceFailed(overview, 'risks')) {
    out.push(dt(language, 'sourceUnknownRisks'));
  } else {
    out.push(
      dt(language, 'countsRisks', {
        total: counted(language, c.risks.total, 'unitRiskOne', 'unitRiskOther'),
        open: c.risks.open,
        critical: c.risks.criticalOpen,
        high: c.risks.highOpen,
        medium: c.risks.mediumOpen,
        low: c.risks.lowOpen,
        closed: c.risks.closed,
        overdue: c.risks.overdueDueDate,
      })
    );
  }
  if (sourceFailed(overview, 'rfis')) {
    out.push(dt(language, 'sourceUnknownRfis'));
  } else {
    out.push(
      dt(language, 'countsRfis', {
        total: counted(language, c.rfis.total, 'unitRfiOne', 'unitRfiOther'),
        awaiting: c.rfis.awaiting,
        overdue: c.rfis.overdue,
        answeredNotClosed: c.rfis.answeredNotClosed,
        terminal: c.rfis.terminal,
      })
    );
  }
  if (sourceFailed(overview, 'change_orders')) {
    out.push(dt(language, 'sourceUnknownChangeOrders'));
  } else {
    out.push(
      dt(language, 'countsChangeOrders', {
        total: counted(language, c.changeOrders.total, 'unitChangeOrderOne', 'unitChangeOrderOther'),
        pending: c.changeOrders.pending,
        overdueDecision: c.changeOrders.overdueDecision,
        exposure: withPeriod(formatCurrency(c.changeOrders.pendingCostExposure)),
      })
    );
  }
  if (
    sourceFailed(overview, 'coordination_milestones') ||
    sourceFailed(overview, 'coordination_interfaces')
  ) {
    out.push(dt(language, 'sourceUnknownCoordination'));
  } else {
    out.push(
      dt(language, 'countsCoordination', {
        outstanding: c.coordination.milestonesOutstanding,
        total: c.coordination.milestonesTotal,
        overdue: c.coordination.milestonesOverdue,
        blocked: c.coordination.interfacesBlocked,
        interfacesOverdue: c.coordination.interfacesOverdue,
      })
    );
  }
  if (sourceFailed(overview, 'meeting_minutes')) {
    out.push(dt(language, 'sourceUnknownMeetingMinutes'));
  } else {
    out.push(
      dt(language, 'countsMeetings', {
        total: counted(language, c.meetingMinutes.total, 'unitRecordOne', 'unitRecordOther'),
        latest:
          c.meetingMinutes.latestAt !== null
            ? dt(language, 'countsMeetingsLatest', { date: formatDate(c.meetingMinutes.latestAt) })
            : dt(language, 'countsMeetingsNoDate'),
        pastDate: c.meetingMinutes.itemsPastRequiredDate,
      })
    );
  }

  out.push('');
  out.push(dt(language, 'phasesHeader'));
  if (sourceFailed(overview, 'tasks') && sourceFailed(overview, 'deliverables')) {
    out.push(dt(language, 'phasesUnknown'));
  } else if (overview.phases.length === 0) {
    out.push(dt(language, 'phasesNone'));
  } else {
    for (const phase of overview.phases) out.push(phaseLine(language, phase));
  }

  out.push('');
  out.push(dt(language, 'milestonesHeader'));
  if (sourceFailed(overview, 'coordination_milestones')) {
    out.push(dt(language, 'sourceUnknownCoordinationGates'));
  } else {
    const outstanding = overview.milestones.filter(
      (m) => !['passed', 'closed'].includes((m.status ?? '').toLowerCase())
    );
    const closed = overview.milestones.length - outstanding.length;
    const lines = outstanding.map((m) => milestoneLine(language, m));
    out.push(
      ...listOrNone(
        language,
        lines,
        outstanding.length,
        MAX_MILESTONES,
        dt(language, 'milestonesNone')
      )
    );
    if (closed > 0) out.push(dt(language, 'milestonesClosedNotListed', { n: closed }));
  }

  out.push('');
  out.push(dt(language, 'deliverablesHeader'));
  if (sourceFailed(overview, 'deliverables')) {
    out.push(dt(language, 'sourceUnknownDeliverables'));
  } else {
    const lines = overview.outstandingDeliverables.map((d) =>
      itemLine(
        language,
        d,
        [
          overview.phases.find((phase) => phase.evidence.some((e) => e.id === d.id))?.name
            ? dt(language, 'deliverablePhase', {
                name: overview.phases.find((phase) => phase.evidence.some((e) => e.id === d.id))
                  ?.name,
              })
            : dt(language, 'deliverablePhaseNotRecorded'),
        ].join(', ')
      )
    );
    out.push(
      ...listOrNone(
        language,
        lines,
        overview.outstandingDeliverables.length,
        MAX_DELIVERABLES,
        dt(language, 'deliverablesNone')
      )
    );
  }

  out.push('');
  out.push(dt(language, 'overdueHeader'));
  let anyOverdue = false;
  const pushOverdue = (label: string, items: OverviewItem[], render: (i: OverviewItem) => string) => {
    if (items.length === 0) return;
    anyOverdue = true;
    out.push(dt(language, 'overdueGroup', { label, n: items.length }));
    out.push(...listOrNone(language, items.map(render), items.length, MAX_OVERDUE, ''));
  };
  const overdueTasks = dt(language, 'overdueTasks');
  const overdueDeliverables = dt(language, 'overdueDeliverables');
  const overdueRisks = dt(language, 'overdueRisks');
  const overdueRfis = dt(language, 'overdueRfis');
  const overdueChangeOrders = dt(language, 'overdueChangeOrders');
  const overdueCoordination = dt(language, 'overdueCoordination');
  pushOverdue(overdueTasks, overview.overdue.tasks, (i) => itemLine(language, i));
  pushOverdue(overdueDeliverables, overview.overdue.deliverables, (i) => itemLine(language, i));
  pushOverdue(overdueRisks, overview.overdue.risks, (i) => riskLine(language, i as RiskItem));
  pushOverdue(overdueRfis, overview.overdue.rfis, (i) => itemLine(language, i));
  pushOverdue(overdueChangeOrders, overview.overdue.changeOrders, (i) => itemLine(language, i));
  pushOverdue(overdueCoordination, overview.overdue.coordination, (i) => itemLine(language, i));
  if (!anyOverdue) {
    if (
      sourceFailed(overview, 'tasks') ||
      sourceFailed(overview, 'deliverables') ||
      sourceFailed(overview, 'rfis') ||
      sourceFailed(overview, 'risks') ||
      sourceFailed(overview, 'change_orders') ||
      sourceFailed(overview, 'coordination_milestones')
    ) {
      out.push(dt(language, 'overdueNoneFailed'));
    } else {
      out.push(dt(language, 'overdueNone'));
    }
  }

  out.push('');
  out.push(dt(language, 'blockedHeader'));
  if (sourceFailed(overview, 'tasks')) {
    out.push(dt(language, 'sourceUnknownTasks'));
  } else {
    out.push(
      ...listOrNone(
        language,
        overview.blockedTasks.map((t) => blockedLine(language, t)),
        overview.blockedTasks.length,
        MAX_BLOCKED,
        dt(language, 'blockedNone')
      )
    );
  }

  out.push('');
  out.push(dt(language, 'atRiskHeader'));
  if (sourceFailed(overview, 'risks')) {
    out.push(dt(language, 'sourceUnknownRisks'));
  } else if (overview.atRisk.length === 0) {
    out.push(
      dt(language, 'atRiskNone', {
        total: counted(language, c.risks.total, 'unitRiskOne', 'unitRiskOther'),
      })
    );
  } else {
    out.push(
      ...listOrNone(
        language,
        overview.atRisk.map((r) => riskLine(language, r)),
        overview.atRisk.length,
        MAX_RISKS,
        dt(language, 'atRiskNoneOpen')
      )
    );
  }

  out.push('');
  out.push(dt(language, 'decisionsHeader'));
  if (overview.decisions.length === 0) {
    if (
      sourceFailed(overview, 'rfis') ||
      sourceFailed(overview, 'change_orders') ||
      sourceFailed(overview, 'coordination_interfaces') ||
      sourceFailed(overview, 'meeting_minutes')
    ) {
      out.push(dt(language, 'overdueNoneFailed'));
    } else {
      out.push(dt(language, 'decisionsNone'));
    }
  } else {
    out.push(
      ...listOrNone(
        language,
        overview.decisions.map((d) => decisionLine(language, d)),
        overview.decisions.length,
        MAX_DECISIONS,
        dt(language, 'decisionsNone')
      )
    );
  }

  if (overview.briefing) {
    out.push(...briefingCommitmentSection(language, overview.briefing));
    out.push(...briefingCorrespondenceSection(language, overview.briefing));
    out.push(...briefingNotesSection(language, overview.briefing));
  }

  // Increment 1C — the review's own deterministic sections. Present ONLY in
  // review mode; the status and briefing outputs are byte-identical without it.
  if (overview.review) {
    out.push(...renderProjectReviewSections(overview.review, language));
  }

  out.push('');
  out.push(dt(language, 'changesHeader'));
  out.push(changeSummary(language, overview.changesSince));
  if (overview.changesSince.items.length > 0) {
    out.push(
      ...overview.changesSince.items
        .slice(0, MAX_CHANGES)
        .map((change) => changeLine(language, change))
    );
    if (overview.changesSince.total > MAX_CHANGES) {
      out.push(
        dt(language, 'changesMore', { n: overview.changesSince.total - MAX_CHANGES })
      );
    }
  }

  if (overview.briefing) {
    out.push(...briefingRecencySection(language, overview.briefing));
  }

  out.push('');
  out.push(dt(language, 'prioritiesHeader'));
  if (overview.nextLook.length === 0) {
    out.push(dt(language, 'prioritiesNone'));
  } else {
    out.push(...overview.nextLook.slice(0, MAX_NEXT).map((item, i) => nextLine(language, item, i)));
    if (overview.nextLook.length > MAX_NEXT) {
      out.push(dt(language, 'prioritiesMore', { n: overview.nextLook.length - MAX_NEXT }));
    }
  }

  out.push('');
  out.push(dt(language, 'recommendationsHeader'));
  out.push(dt(language, 'recommendationsNone'));

  out.push('');
  out.push(dt(language, 'warningsHeader'));
  const conflictWarnings = overview.dataWarnings.filter(
    (w) => w.severity === 'conflict' || w.severity === 'warning'
  );
  if (conflictWarnings.length === 0) {
    out.push(dt(language, 'warningsNone'));
  } else {
    for (const warning of conflictWarnings.slice(0, MAX_WARNINGS)) {
      const ids =
        warning.evidence.length > 0
          ? ` ${warning.evidence.map((e) => idSuffix(language, e)).join(' ')}`
          : '';
      out.push(dt(language, 'warningLine', { code: warning.code, message: warning.message, ids }));
    }
    if (conflictWarnings.length > MAX_WARNINGS) {
      out.push(dt(language, 'warningsMore', { n: conflictWarnings.length - MAX_WARNINGS }));
    }
  }
  if (overview.dataWarningsTruncated) {
    out.push(dt(language, 'warningsTruncated', { n: overview.dataWarnings.length }));
  }

  out.push('');
  out.push(dt(language, 'unknownHeader'));
  if (overview.unknowns.length === 0 && !overview.briefing?.unknowns.length) {
    out.push(dt(language, 'unknownNone'));
  } else {
    for (const unknown of overview.unknowns) out.push(`- ${unknown}`);
    if (overview.briefing) {
      for (const unknown of overview.briefing.unknowns) {
        if (!overview.unknowns.includes(unknown)) out.push(`- ${unknown}`);
      }
    }
  }

  out.push('');
  out.push(dt(language, 'sourcesHeader'));
  out.push(
    dt(language, 'sourcesRead', {
      sources:
        language === 'en'
          ? overview.coverage.read.join(', ') || dt(language, 'sourcesNone')
          : overview.coverage.read.map((s) => sourceWord(language, s)).join(', ') ||
            dt(language, 'sourcesNone'),
    })
  );
  if (overview.briefing) out.push(briefingSourceLine(language, overview.briefing));
  if (overview.coverage.failed.length > 0) {
    out.push(
      dt(language, 'sourcesFailed', {
        failed: overview.coverage.failed
          .map((f) =>
            language === 'en'
              ? `${f.source} (${f.error})`
              : `${sourceWord(language, f.source)} (${f.error})`
          )
          .join(', '),
      })
    );
  }
  const foreign = Object.entries(overview.coverage.foreignRowsDropped).filter(([, n]) => (n ?? 0) > 0);
  if (foreign.length > 0) {
    out.push(
      dt(language, 'sourcesForeign', {
        rows: foreign
          .map(([source, n]) =>
            language === 'en' ? `${source}=${n}` : `${sourceWord(language, source)}=${n}`
          )
          .join(', '),
      })
    );
  }

  return out.join('\n');
}
