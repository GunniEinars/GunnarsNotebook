/**
 * The morning briefing — "what changed since I last looked, and what needs me".
 *
 * This is deliberately NOT Project Pulse. Pulse answers "where does this project
 * stand across every register" and is run on demand per project. The briefing
 * answers a question with a clock in it: what arrived, what it changed, what is
 * waiting for a decision, and what is on today. It reuses Pulse's data where Pulse
 * has already put it (`latestProjectPulse` in `app_state`) rather than recomputing
 * a snapshot, and it reuses the Mission and Activity ledgers rather than inventing
 * a scoring model.
 *
 * Every number here is COUNTED from real rows, never estimated and never scored.
 * The old brief said "Active Projects: 4" because four rows said `active`; this one
 * says "3 proposed updates" because three proposal rows exist. No executive
 * summary, no synthesised confidence, nothing that a PM would have to verify.
 */

import { tauriAdapter } from '../tauriAdapter';
import { ipc } from '../ipc';
import { appWarn } from '../../store/useLogStore';
import { isOpenRisk } from '../riskStatus';
import { isOpenTask } from '../taskStatus';
import { rowsOnLiveProjects } from '../projectVisibility';
import { loadCommunicationProposals } from './proposals';
import { parseStoredAnalysis } from './types';
import { loadLatestProjectPulse } from '../pulseStore';
import { manageableProjects } from '../projectLifecycle';
import type { Communication, StoredFinding } from './types';

/**
 * A read that could not be completed. The card must never turn one of these into
 * a zero, because "0 overdue tasks" and "I could not read the tasks" are
 * different facts and only one of them is an all-clear.
 */
export type BriefingSource = 'projects' | 'tasks' | 'communications' | 'missions' | 'meetings' | 'risks';

/** The compact portfolio snapshot the unified briefing shows under the greeting. */
export interface BriefingPortfolio {
  /** Projects Atlas may manage — lifecycle Active and a non-terminal status. */
  activeProjects: number;
  activeProjectNames: string[];
  /** Still owed, through `isOpenTask` (the same predicate the KPI card uses). */
  openTasks: number;
  overdueTasks: number;
  overdueTaskTitles: string[];
  /** A task status count, deliberately narrower than `openTasks`. */
  inProgressTasks: number;
}

export interface BriefingChange {
  /** The proposal id, when this change awaits a decision. */
  proposalId?: string;
  communicationId: string;
  projectId: string | null;
  projectName: string;
  /** The register label: `RFI-031`, `AF-102`, or a task title. */
  label: string;
  /** The stored analysis finding, for its evidence. */
  finding?: StoredFinding;
  actionType?: string;
}

export interface BriefingMeeting {
  id: string;
  title: string;
  startAt: number;
  endAt: number | null;
  projectId: string | null;
  projectName: string;
}

export interface MorningBriefing {
  /** The window's start — yesterday, local midnight. */
  since: number;
  communicationsProcessed: number;
  meetingsProcessed: number;
  changesDetected: number;
  /** Proposed updates awaiting a decision, newest first. */
  proposedChanges: BriefingChange[];
  /** Messages whose project the PM still has to identify. */
  needsClassification: BriefingChange[];
  /** Mission responsibilities: how many want a decision vs. how many are fine. */
  responsibilities: { needsAttention: number; monitoring: number };
  todayMeetings: BriefingMeeting[];
  /** The latest stored Pulse headline per project, when one exists. */
  pulseHeadlines: Array<{ projectId: string; projectName: string; headline: string; generatedAt: number }>;
  /** Open risks across the portfolio — a count, not a judgement. */
  openRisks: number;
  /** The compact "where the work stands" summary. */
  portfolio: BriefingPortfolio;
  /** Reads that failed this build. Empty means every source answered. */
  degraded: BriefingSource[];
}

/** Yesterday at local midnight. */
function startOfYesterday(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 0, 0, 0, 0).getTime();
}

/** Today's local window. */
function todayWindow(now: number): { start: number; end: number } {
  const d = new Date(now);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
  return { start, end: start + 86_400_000 - 1 };
}

/**
 * Build the briefing. Read-only, no model call, no mutation — the delivered
 * surface is a summary of rows that already exist.
 */
export async function buildMorningBriefing(now: number = Date.now()): Promise<MorningBriefing> {
  const since = startOfYesterday(now);
  const { start, end } = todayWindow(now);
  const degraded: BriefingSource[] = [];

  const projects = await trackedList<any>('projects', 'project:list', undefined, degraded);
  const nameOf = new Map(projects.map((p) => [String(p.id), String(p.name ?? '')]));
  // Which projects the briefing may speak about as live work. A Frozen or
  // Closed project's name is still in `nameOf` (so an already-pending proposal
  // for one can be rendered truthfully rather than as a blank), but it does not
  // get new attention items raised about it — see the `manageable` filter on
  // the proposal list below.
  const liveProjects = manageableProjects(projects);
  const manageable = new Set(liveProjects.map((p) => String(p.id)));

  // ── Portfolio snapshot ───────────────────────────────────────────────────
  // One `task:list` read feeds the whole briefing. Proactive surfaces never
  // count a Frozen/Closed project's work (`rowsOnLiveProjects`), and "open"
  // is `isOpenTask` — the same predicate the KPI card uses — so the two
  // numbers on the Dashboard cannot silently disagree about what open means.
  const taskRows = rowsOnLiveProjects(
    await trackedList<any>('tasks', 'task:list', {}, degraded),
    (t: any) => t.projectId,
    projects,
  );
  const openTaskRows = taskRows.filter((t: any) => isOpenTask(t));
  const overdueTaskRows = openTaskRows.filter(
    (t: any) => typeof t.dueDate === 'number' && t.dueDate < now,
  );
  const portfolio: BriefingPortfolio = {
    activeProjects: liveProjects.length,
    activeProjectNames: liveProjects.map((p: any) => String(p.name ?? '')),
    openTasks: openTaskRows.length,
    overdueTasks: overdueTaskRows.length,
    overdueTaskTitles: overdueTaskRows.map((t: any) => String(t.title ?? '')),
    inProgressTasks: openTaskRows.filter((t: any) => t.status === 'in-progress').length,
  };

  // ── Communications in the window ─────────────────────────────────────────
  let recent: Communication[] = [];
  try {
    recent = (await ipc.communication.list(undefined, undefined, undefined, undefined, 200)) ?? [];
  } catch (e) {
    degraded.push('communications');
    appWarn('[Briefing]', 'Could not load communications', { error: String(e) });
  }
  const inWindow = recent.filter((c) => c.timestamp >= since && c.associationState === 'trusted');
  const emailsProcessed = inWindow.filter((c) => c.kind === 'email').length;
  // "Meetings reviewed" means meetings that HAVE HAPPENED. A meeting's
  // communication timestamp is its start time, so counting every row in the
  // window included this afternoon's meetings — a briefing that says Atlas has
  // already reviewed a meeting that has not taken place yet.
  const meetingsProcessed = inWindow.filter((c) => c.kind === 'meeting' && c.timestamp <= now).length;

  // ── Pending proposed updates ─────────────────────────────────────────────
  // Filtered to manageable projects: a proposal raised while a project was
  // Active can still be sitting `pending` when it is frozen or closed, and the
  // briefing must not keep presenting it as a decision to make. It is not
  // destroyed — it stays in the ledger and is refused at approval time by
  // `revalidateProposal` — it is simply not live work any more.
  const proposals = (await loadCommunicationProposals({ status: 'pending', limit: 100 })).filter(
    (p) => !p.projectId || manageable.has(String(p.projectId)),
  );
  const byId = new Map(recent.map((c) => [c.id, c]));

  const proposedChanges: BriefingChange[] = proposals.map((p) => {
    const communication = byId.get(p.sourceCommunicationId);
    const finding = findProposedFinding(communication, p.targetId, p.actionType);
    return {
      proposalId: p.id,
      communicationId: p.sourceCommunicationId,
      projectId: p.projectId,
      projectName: p.projectId ? (nameOf.get(p.projectId) ?? '') : '',
      label: labelForProposal(p.targetType, p.targetId, p.reason),
      finding,
      actionType: p.actionType,
    };
  });

  // ── Messages the PM must classify ────────────────────────────────────────
  const ambiguous = recent.filter((c) => c.associationState === 'ambiguous');
  const needsClassification: BriefingChange[] = ambiguous.map((c) => ({
    communicationId: c.id,
    projectId: null,
    projectName: '',
    label: c.subject,
  }));

  // ── Mission responsibilities ─────────────────────────────────────────────
  let responsibilities = { needsAttention: 0, monitoring: 0 };
  try {
    const intents = (await ipc.scheduledIntent.list()) || [];
    // A Mission on a Frozen/Closed project is DEFERRED by the evaluator. It is
    // still stored (and is counted when the project is reactivated), but it is
    // not "ongoing" work on the Dashboard.
    const missions = intents.filter(
      (i) =>
        i.commitmentKind === 'mission' &&
        (!i.projectId || manageable.has(String(i.projectId))),
    );
    responsibilities = {
      needsAttention: missions.filter((m) => m.missionStatus === 'needs_attention').length,
      monitoring: missions.filter((m) => m.missionStatus === 'active').length,
    };
  } catch (e) {
    degraded.push('missions');
    appWarn('[Briefing]', 'Could not count Mission responsibilities', { error: String(e) });
  }

  // ── Today's meetings ─────────────────────────────────────────────────────
  const events = await trackedList<any>('meetings', 'event:list', { startDate: start, endDate: end }, degraded);
  const todayMeetings: BriefingMeeting[] = events
    .filter((e) => typeof e.startDate === 'number' && e.startDate >= start && e.startDate <= end)
    .sort((a, b) => a.startDate - b.startDate)
    .map((e) => ({
      id: String(e.id),
      title: String(e.title ?? ''),
      startAt: e.startDate,
      endAt: typeof e.endDate === 'number' ? e.endDate : null,
      projectId: e.projectId ?? null,
      projectName: e.projectId ? (nameOf.get(String(e.projectId)) ?? '') : '',
    }));

  // ── Open risks (a count, portfolio-wide) ─────────────────────────────────
  // Through `trackedList`, not `safeList`: a failed per-project read must mark
  // `risks` degraded rather than contribute a silent zero to the total.
  let openRisks = 0;
  for (const project of projects) {
    const risks = await trackedList<any>('risks', 'risk:list', { projectId: project.id }, degraded);
    openRisks += risks.filter((r) => isOpenRisk(r)).length;
  }

  // ── Stored Pulse headlines (no recomputation) ────────────────────────────
  const pulseHeadlines: MorningBriefing['pulseHeadlines'] = [];
  for (const project of projects.slice(0, 12)) {
    const stored = await loadLatestProjectPulse(String(project.id));
    if (stored?.output?.headline) {
      pulseHeadlines.push({
        projectId: String(project.id),
        projectName: String(project.name ?? ''),
        headline: stored.output.headline,
        generatedAt: stored.generatedAt,
      });
    }
  }

  return {
    since,
    communicationsProcessed: emailsProcessed + meetingsProcessed,
    meetingsProcessed,
    // "Changes detected" counts SUPPORTED changes — a proposal is a reading of a
    // message that survived evidence validation. An ambiguous message is the
    // opposite: nothing was read into it, which is why it needs a human. Adding
    // the two together claimed findings that do not exist; the ambiguous count
    // has its own field (`needsClassification`) and its own card section.
    changesDetected: proposals.length,
    proposedChanges,
    needsClassification,
    responsibilities,
    todayMeetings,
    pulseHeadlines,
    openRisks,
    portfolio,
    degraded,
  };
}

/**
 * A read that records its own failure instead of returning a bare empty list.
 * `safeList` alone cannot tell "no rows" from "the read failed", and that is the
 * difference between an all-clear and a lie.
 */
async function trackedList<T>(
  source: BriefingSource,
  channel: string,
  args: unknown,
  degraded: BriefingSource[],
): Promise<T[]> {
  try {
    return ((await tauriAdapter.invoke<T[]>(channel, args)) || []) as T[];
  } catch (e) {
    degraded.push(source);
    appWarn('[Briefing]', `Could not load ${source}`, { error: String(e) });
    return [];
  }
}

/** The stored finding that produced a proposal, for its evidence line. */
function findProposedFinding(
  communication: Communication | undefined,
  targetId: string,
  actionType: string | undefined,
): StoredFinding | undefined {
  void actionType;
  const analysis = communication ? parseStoredAnalysis(communication.analysisJson) : null;
  if (!analysis) return undefined;
  return analysis.findings.find((f) => f.entityId === targetId && f.proposed);
}

/**
 * The card's label. `reason` is stored DATA (`AF-102 → 2026-09-24`), because the
 * surface is bilingual — the sentence a PM reads is composed from i18n keys, and
 * only the identifying half comes from the record.
 */
function labelForProposal(targetType: string, targetId: string, reason: string): string {
  const head = reason.split('→')[0]?.trim();
  if (head) return head;
  return targetType ? `${targetType} ${targetId.slice(0, 8)}` : '';
}
