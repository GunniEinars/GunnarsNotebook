/**
 * Mission action proposals — ATLAS_EVOLUTION_PLAN.md Delivery 9.
 *
 * A Mission does NOT take action. It produces a **proposal**; the application
 * decides whether it may execute:
 *
 *   Mission evaluation → structured proposal → user approves THE EXACT ACTION
 *     → revalidate scope + preconditions → toolExecutor → wasApplied() → applied
 *
 * Three rules this module exists to enforce:
 *   - **Capability is code-owned.** A Mission type may DECLARE a semantic
 *     capability (`create_follow_up_task`); only `MISSION_ACTION_CAPABILITIES`
 *     maps it to a canonical tool. A model never chooses the tool.
 *   - **Approval binds the frozen action.** The exact `toolArgs` are stored with
 *     the proposal and executed verbatim. Nothing re-asks a model what it meant.
 *   - **Truth comes from `wasApplied()`,** never from "no exception" or a
 *     success-shaped string.
 */

import { ipc } from './ipc';
import { tauriAdapter } from './tauriAdapter';
import { toolExecutor } from './toolExecutor';
import { createSystemAuthority } from './atlasRuntime/mutationAuthority';
import { wasApplied } from './toolOutcome';
import { appError } from '../store/useLogStore';
import { missionEntry, isTerminalMissionStatus, missionTargetLabel } from './autonomousAgent/missions';
import { recordAtlasActivity } from './atlasActivity';
import { revalidateCommunicationProposal } from './communications/proposals';
import { COMMUNICATION_ACTION_LABELS } from './communications/capabilities';
import { lifecycleExpiryReason, projectAuthority } from './projectLifecycle';
import type { AtlasActionProposal, ScheduledIntent } from './bindings';
import type { TaskPriority } from '@/shared/types';

export type MissionActionType = 'create_follow_up_task';

/**
 * The ONE capability policy. Deliberately tiny: `create_task` is internal,
 * explicit, attributable, reversible, useful and independently verifiable — and
 * it does NOT pretend an external outcome already happened, which is why no
 * status mutation is offered here.
 */
export const MISSION_ACTION_CAPABILITIES: Record<MissionActionType, { toolName: string; label: string }> = {
  create_follow_up_task: { toolName: 'create_task', label: 'Create a follow-up task' },
};

export const MISSION_ACTION_TYPES: readonly MissionActionType[] = Object.keys(
  MISSION_ACTION_CAPABILITIES,
) as MissionActionType[];

export function isMissionActionType(value: string): value is MissionActionType {
  return Object.prototype.hasOwnProperty.call(MISSION_ACTION_CAPABILITIES, value);
}

const DAY_MS = 86_400_000;

export interface FollowUpTaskInput {
  targetLabel: string;
  objective: string;
  reason: string;
  /** The effective deadline the Mission is working to, if any. */
  deadlineAt: number | null;
  projectId: string;
  now: number;
}

/**
 * Deterministic task fields — no model, so this path cannot depend on local or
 * cloud inference. The due date is bounded and documented: the day BEFORE the
 * deadline when one is known and still ahead, otherwise tomorrow. Priority is
 * `high` because the proposal only exists on an escalation.
 */
export function buildFollowUpTaskArgs(input: FollowUpTaskInput): Record<string, unknown> {
  const dueDate =
    input.deadlineAt && input.deadlineAt > input.now ? input.deadlineAt - DAY_MS : input.now + DAY_MS;
  return {
    projectId: input.projectId,
    title: `Follow up ${input.targetLabel}`,
    description: [
      `Atlas follow-up from a Mission.`,
      `Objective: ${input.objective}`,
      `Reason: ${input.reason}`,
    ].join('\n'),
    dueDate,
    priority: 'high' as TaskPriority,
    status: 'todo',
  };
}

export interface ProposeMissionActionInput {
  mission: ScheduledIntent;
  targetType: string;
  targetId: string;
  targetLabel: string;
  reason: string;
  /** The attention occurrence — the proposal's structural identity. */
  occurrence: string;
  /** The Activity attention item this proposal belongs to. */
  sourceActivityId?: string;
  deadlineAt: number | null;
  now: number;
}

/**
 * Raise ONE proposal for one attention occurrence. Fire-and-forget and
 * non-throwing: a proposal failure must never break the Mission evaluation that
 * produced it. The database's UNIQUE dedupe key is what actually prevents
 * duplicates — this function simply tries.
 */
export function proposeMissionAction(input: ProposeMissionActionInput): void {
  const actionType: MissionActionType = 'create_follow_up_task';
  const capability = MISSION_ACTION_CAPABILITIES[actionType];

  try {
    const toolArgs = buildFollowUpTaskArgs({
      targetLabel: input.targetLabel,
      objective: input.mission.missionObjective || input.mission.title || '',
      reason: input.reason,
      deadlineAt: input.deadlineAt,
      projectId: input.mission.projectId ?? '',
      now: input.now,
    });

    void ipc.atlasProposal
      .create({
        projectId: input.mission.projectId ?? null,
        commitmentId: input.mission.id,
        missionKind: input.mission.missionKind,
        sourceActivityId: input.sourceActivityId ?? '',
        actionType,
        toolName: capability.toolName,
        toolArgs,
        reason: input.reason,
        targetType: input.targetType,
        targetId: input.targetId,
        // Structural identity: ONE proposal per (action, mission, occurrence).
        occurrenceId: input.occurrence,
      })
      .catch((e) => {
        appError('[Proposals]', 'Could not record a Mission action proposal', {
          mission: input.mission.id,
          error: String(e),
        });
      });
  } catch (e) {
    appError('[Proposals]', 'Could not build a Mission action proposal', { mission: input.mission.id, error: String(e) });
  }
}

/** Expire every still-actionable proposal for a Mission. Called when it stops needing attention. */
export async function expireProposalsForCommitment(commitmentId: string): Promise<void> {
  try {
    await ipc.atlasProposal.expireForCommitment(commitmentId);
  } catch (e) {
    appError('[Proposals]', 'Could not expire proposals', { commitmentId, error: String(e) });
  }
}

/**
 * Pending Mission proposals for the panel that matches them to attention rows.
 *
 * Filtered to the Mission producer: a communication proposal is not bound to a
 * Mission and belongs to the Project Intelligence surface, not this list.
 */
export async function loadProposals(projectId?: string, status?: string): Promise<AtlasActionProposal[]> {
  return (await ipc.atlasProposal.list(projectId, status, 50, 'mission')) ?? [];
}

/** Fetch a Mission type's canonical rows. `projectId` is required — see `deliverable_list`. */
async function fetchTargets(targetType: string, projectId: string): Promise<any[]> {
  try {
    if (targetType === 'rfi') return (await tauriAdapter.invoke<any[]>('rfi:list', { projectId })) || [];
    if (targetType === 'deliverable') return (await tauriAdapter.invoke<any[]>('deliverable_list', { projectId })) || [];
    return [];
  } catch {
    return [];
  }
}

/**
 * Revalidate BEFORE executing (Delivery 9 §11/§12/§35). Approval may happen hours
 * later and the world may have moved: the project, the Mission, or the thing it
 * was about can be gone, and the Mission may already have achieved its objective.
 * A stale approval must EXPIRE, never apply.
 *
 * Two producers, two questions. A Mission proposal asks whether the Mission still
 * needs the action; a COMMUNICATION proposal has no Mission and asks whether the
 * change is still meaningful for the row (`communications/proposals.ts`). Both
 * answers mean the same thing here: do not apply, expire with a truthful reason.
 */
export async function revalidateProposal(
  proposal: AtlasActionProposal,
): Promise<{ ok: true; mission: ScheduledIntent | null; target: any } | { ok: false; reason: string }> {
  if (!proposal.projectId) return { ok: false, reason: 'its project is no longer recorded' };

  // ── Meeting source (B3 P-12) ───────────────────────────────────────────
  //
  // A meeting proposal is NOT a Mission and NOT a communication. It must never
  // reach either branch below: the Mission lookup would expire it as "the
  // Mission no longer exists" because its commitment id is empty.
  //
  // Rust owns the verdict. This branch asks the ONE reconciliation command to
  // re-derive the proposal's source against the fresh meeting, then re-reads the
  // authoritative row. The row is the truth — a returned `ok` never overrides an
  // expiry Rust just committed.
  if (proposal.sourceKind === 'meeting') {
    const meetingId = proposal.sourceMeetingId;
    if (!meetingId) {
      return { ok: false, reason: 'its source meeting is no longer recorded' };
    }
    let reconciliation;
    try {
      reconciliation = await ipc.atlasMeetingProposal.reconcile(meetingId, proposal.id);
    } catch (e) {
      return { ok: false, reason: `its source meeting could not be reconciled: ${String(e)}` };
    }

    const stored = await ipc.atlasProposal.get(proposal.id).catch(() => null);
    if (!stored) return { ok: false, reason: 'the proposal no longer exists' };
    if (stored.status === 'expired') {
      return {
        ok: false,
        reason:
          stored.failureReason ||
          reconciliation.rows.find((row) => row.proposalId === proposal.id)?.reason ||
          'its source changed after extraction',
      };
    }
    if (stored.status !== 'pending') {
      return { ok: false, reason: `the proposal is ${stored.status}` };
    }

    const outcome = reconciliation.rows.find((row) => row.proposalId === proposal.id);
    if (!outcome) {
      return { ok: false, reason: 'the proposal could not be reconciled against its meeting' };
    }
    // `promoted` is the one permitted `no:` -> `id:` completion and the row is
    // still pending; it is a successful revalidation, not a stale source.
    if (outcome.outcome !== 'pending' && outcome.outcome !== 'promoted') {
      return {
        ok: false,
        reason: outcome.reason || 'its source changed after extraction',
      };
    }
    return { ok: true, mission: null, target: null };
  }

  const project = await tauriAdapter.invoke<any>('project:get', { id: proposal.projectId }).catch(() => null);
  if (!project) return { ok: false, reason: 'its project no longer exists' };

  // ── Lifecycle, re-checked at the moment of application ────────────────
  //
  // A proposal raised while the project was Active must NOT remain applicable
  // once it is Frozen or Closed. This is the release's explicit race: analysis
  // ran while Active, the user froze the project, the analysis finished, and
  // the proposal would otherwise be applied to a project Atlas has been told to
  // leave alone. The row is read here rather than trusted from when the
  // proposal was created — the whole point is that it may have changed since.
  //
  // The reason names the state, so the expiry shown to the user is truthful
  // rather than a vague "no longer applies".
  const authority = projectAuthority(project);
  if (!authority.canApplyMutation) {
    return { ok: false, reason: lifecycleExpiryReason(authority.reason) };
  }

  if (proposal.sourceKind === 'communication') {
    const verdict = await revalidateCommunicationProposal(proposal);
    return verdict.ok ? { ok: true, mission: null, target: null } : verdict;
  }

  const intents = (await ipc.scheduledIntent.list(proposal.projectId)) || [];
  const mission = intents.find((i) => i.id === proposal.commitmentId);
  if (!mission) return { ok: false, reason: 'the Mission no longer exists' };
  if (mission.status !== 'pending' && mission.status !== 'paused') {
    return { ok: false, reason: 'the Mission is no longer active' };
  }
  // The strongest case: the objective was achieved (or became impossible) before
  // the user got round to approving. Never apply a follow-up for finished work.
  if (isTerminalMissionStatus(mission.missionStatus)) {
    return { ok: false, reason: 'the Mission already reached its outcome' };
  }
  if (mission.missionStatus !== 'needs_attention') {
    return { ok: false, reason: 'the Mission no longer needs attention' };
  }

  const entry = missionEntry(mission.missionKind);
  if (!entry) return { ok: false, reason: 'its Mission type is no longer supported' };

  const rows = await fetchTargets(entry.targetType, proposal.projectId);
  const target = rows.find((r) => r.id === proposal.targetId);
  if (!target) return { ok: false, reason: 'the item this action was about no longer exists' };

  // The target may have reached its outcome without the Mission being re-evaluated
  // yet — ask the type's OWN evaluator rather than a second copy of the rule.
  const evaluation = entry.evaluateTarget(target, mission, Date.now());
  if (evaluation.outcome === 'completed' || evaluation.outcome === 'blocked') {
    return { ok: false, reason: evaluation.reason ?? 'the item already reached its outcome' };
  }

  return { ok: true, mission, target };
}

export interface ApplyProposalResult {
  ok: boolean;
  status: string;
  message: string;
}

/**
 * Approve AND apply one proposal. The two are separated on purpose (§30):
 * approval is a state transition; application is only claimed once
 * `wasApplied()` proves the write landed.
 *
 * `claim()` is the exactly-once gate — a double-click, a reload or a retried
 * callback gets `false` and must not execute.
 */
export async function approveAndApplyProposal(proposalId: string): Promise<ApplyProposalResult> {
  try {
    const proposal = await ipc.atlasProposal.get(proposalId);
    if (!proposal) return { ok: false, status: 'missing', message: 'That action proposal no longer exists.' };
    if (proposal.status !== 'pending') {
      return { ok: false, status: proposal.status, message: `That action is already ${proposal.status}.` };
    }

    // ── Meeting proposals are NOT executable here (B3 P-12) ──────────────
    //
    // P-12 authorises source REVALIDATION, not meeting task application. A
    // successfully revalidated meeting proposal must still not become executable
    // through this generic Mission/communication path: it has no claim/receipt
    // transaction and the Rust lifecycle commands deliberately refuse it. Fail
    // closed BEFORE `claim()` (and before any `expire()`), so this path changes
    // nothing at all.
    if (proposal.sourceKind === 'meeting') {
      return {
        ok: false,
        status: 'blocked',
        message:
          'Meeting proposals cannot be applied through the generic approval path. Their source is revalidated by the meeting review flow; task application is not part of this release.',
      };
    }

    const revalidation = await revalidateProposal(proposal);
    if (!revalidation.ok) {
      await ipc.atlasProposal.expire(proposalId, revalidation.reason);
      return { ok: false, status: 'expired', message: `Not applied — ${revalidation.reason}.` };
    }

    const claimed = await ipc.atlasProposal.claim(proposalId);
    if (!claimed) {
      return { ok: false, status: 'approved', message: 'That action was already approved.' };
    }

    // Execute the FROZEN action through the canonical executor. `projectId` comes
    // from the proposal, never from whatever page happens to be open.
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(proposal.toolArgs || '{}');
    } catch {
      await ipc.atlasProposal.markFailed(proposalId, 'stored arguments were unreadable');
      return { ok: false, status: 'failed', message: 'Not applied — the stored action was unreadable.' };
    }

    const result = await toolExecutor.execute(
      { id: `proposal_${proposalId}`, name: proposal.toolName, args },
      {
        sessionId: 'mission-proposal',
        projectId: proposal.projectId ?? undefined,
        aiSource: 'atlas',
        // v3.79.23 2b-1 — a human approved THIS frozen action, so it is a
        // separately authorized pathway: scoped to the proposal's project and
        // to the single approved tool, SINGLE-USE, and CONTENT-BOUND to the
        // exact stored arguments. The model cannot substitute a different
        // operation, target or argument set. `claim()` (above) remains the
        // exactly-once gate; this authority is the permission half.
        mutationAuthority: createSystemAuthority({
          subsystem: 'approved-proposal',
          projectId: proposal.projectId ?? undefined,
          tools: [proposal.toolName],
          oneShot: true,
          boundArgs: args,
        }),
        // The correlation id names what the action came from, so an applied
        // communication proposal can be traced back to its message and a
        // meeting proposal (P-12) to its source meeting — never an empty
        // Mission id.
        correlationId: proposalCorrelationId(proposal),
      } as any,
    );

    // Truth is structural. A success-shaped message is not proof of a write.
    if (!wasApplied(result.content, result.metadata)) {
      await ipc.atlasProposal.markFailed(proposalId, result.content);
      if (proposal.sourceKind === 'communication') {
        recordAtlasActivity({
          eventType: 'communication.proposal_failed',
          projectId: proposal.projectId,
          title: 'A proposed update could not be applied',
          summary: result.content,
          sourceType: 'proposal',
          sourceId: proposalId,
          entityType: proposal.targetType,
          entityId: proposal.targetId,
          occurrenceId: 'failed',
        });
      } else {
        recordAtlasActivity({
          eventType: 'mission.action_failed',
          projectId: proposal.projectId,
          title: `Could not apply a proposed action`,
          summary: result.content,
          sourceType: 'proposal',
          sourceId: proposalId,
          entityType: proposal.targetType,
          entityId: proposal.targetId,
          occurrenceId: 'failed',
        });
      }
      return { ok: false, status: 'failed', message: result.content };
    }

    await ipc.atlasProposal.markApplied(proposalId);
    if (proposal.sourceKind === 'communication') {
      recordAtlasActivity({
        eventType: 'communication.proposal_applied',
        projectId: proposal.projectId,
        title: 'An approved update from a message was applied',
        summary: proposal.reason || result.content,
        sourceType: 'proposal',
        sourceId: proposalId,
        entityType: proposal.targetType,
        entityId: proposal.targetId,
        occurrenceId: 'applied',
        correlationId: `communication:${proposal.sourceCommunicationId}`,
      });
    } else {
      recordAtlasActivity({
        eventType: 'mission.action_applied',
        projectId: proposal.projectId,
        title: `Atlas created a follow-up task`,
        summary: String(args.title ?? ''),
        sourceType: 'proposal',
        sourceId: proposalId,
        entityType: proposal.targetType,
        entityId: proposal.targetId,
        occurrenceId: 'applied',
      });
    }
    return { ok: true, status: 'applied', message: result.content };
  } catch (e) {
    appError('[Proposals]', 'Approving a proposal threw', { proposalId, error: String(e) });
    return { ok: false, status: 'failed', message: String(e) };
  }
}

/** Decline a proposal. Records the refusal and performs ZERO mutation. */
export async function denyProposal(proposalId: string): Promise<boolean> {
  try {
    const proposal = await ipc.atlasProposal.get(proposalId).catch(() => null);
    const denied = await ipc.atlasProposal.deny(proposalId);
    if (denied && proposal?.sourceKind === 'communication') {
      recordAtlasActivity({
        eventType: 'communication.proposal_declined',
        projectId: proposal.projectId,
        title: 'A proposed update was declined',
        summary: proposal.reason || '',
        sourceType: 'proposal',
        sourceId: proposalId,
        entityType: proposal.targetType,
        entityId: proposal.targetId,
        occurrenceId: 'declined',
      });
    }
    return denied;
  } catch (e) {
    appError('[Proposals]', 'Could not decline a proposal', { proposalId, error: String(e) });
    return false;
  }
}

/**
 * Human label for a pending proposal, e.g. `Create a follow-up task`.
 *
 * ONE label lookup for every producer: a Mission capability's label, a
 * communication action's, or the meeting source's. A second map beside the
 * capability tables would be wording that drifts from what is actually proposed.
 */
export const MEETING_PROPOSAL_ACTION_LABEL = 'Create a task from the meeting';

export function describeProposal(proposal: AtlasActionProposal): string {
  if (proposal.sourceKind === 'communication') {
    return COMMUNICATION_ACTION_LABELS[proposal.actionType] ?? proposal.actionType;
  }
  if (proposal.sourceKind === 'meeting') {
    // The frozen title is what the user is approving; a raw `create_task` would
    // tell them nothing about which sentence became a task.
    const title = proposalTaskTitle(proposal);
    return title ? `${MEETING_PROPOSAL_ACTION_LABEL}: "${title}"` : MEETING_PROPOSAL_ACTION_LABEL;
  }
  return MISSION_ACTION_CAPABILITIES[proposal.actionType as MissionActionType]?.label ?? proposal.actionType;
}

/**
 * The correlation id for a proposal's originating record. A meeting proposal has
 * no Mission, so its empty `commitmentId` must never be used as correlation.
 */
export function proposalCorrelationId(proposal: AtlasActionProposal): string {
  if (proposal.sourceKind === 'meeting') return `meeting:${proposal.sourceMeetingId}`;
  if (proposal.sourceKind === 'communication') {
    return `communication:${proposal.sourceCommunicationId}`;
  }
  return proposal.commitmentId;
}

/** The frozen task title, for display in the approval UI. Never regenerated at execution. */
export function proposalTaskTitle(proposal: AtlasActionProposal): string {
  try {
    return String(JSON.parse(proposal.toolArgs || '{}').title ?? '');
  } catch {
    return '';
  }
}

/** The frozen due date, for display. The user approves what they were shown. */
export function proposalTaskDue(proposal: AtlasActionProposal): number | null {
  try {
    const due = JSON.parse(proposal.toolArgs || '{}').dueDate;
    return typeof due === 'number' && due > 0 ? due : null;
  } catch {
    return null;
  }
}

export { missionTargetLabel };
