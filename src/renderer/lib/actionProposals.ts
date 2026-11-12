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
import { appError, appWarn } from '../store/useLogStore';
import { missionEntry, isTerminalMissionStatus, missionTargetLabel } from './autonomousAgent/missions';
import { recordAtlasActivity } from './atlasActivity';
import { revalidateCommunicationProposal } from './communications/proposals';
import { COMMUNICATION_ACTION_LABELS } from './communications/capabilities';
import { lifecycleExpiryReason, lifecycleOf, projectAuthority } from './projectLifecycle';
import { requiresHumanApproval } from './humanApproval';
import type {
  AtlasActionProposal,
  MeetingProposalOutcome,
  MeetingProposalRecoveryResult,
  ScheduledIntent,
} from './bindings';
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

export interface ApplyProposalOptions {
  /**
   * The project the REVIEW surface is showing. Required for a meeting proposal:
   * Revision 4 §3 P4 is a live check, not a tautology over the stored project.
   */
  reviewProjectId?: string;
}

// ── B3 P-9 — meeting apply: claim, dispatch, ONE executor, outcome ───────────
//
// A meeting proposal is not a Mission and not a communication. It has its own
// Rust claim/lease/dispatch/receipt lifecycle and one atomic task transaction.
// The apply calls the SAME `toolExecutor` and the SAME `task:create`; it never
// trusts the executor's success text. After ANY execution (return, error, throw
// or lost IPC) it reads `atlas_meeting_proposal_outcome` before classifying.

export const MEETING_APPLY_LEASE_MS = 180_000;
export const MEETING_DISPATCH_BOUND_MS = 60_000;

const MEETING_TASK_FIELDS = new Set([
  'title',
  'description',
  'assignee',
  'dueDate',
  'projectId',
]);

let meetingApplyInstanceId = '';
const activeMeetingClaims = new Set<string>();

function randomExecutionId(): string {
  const cryptoApi = typeof globalThis !== 'undefined' ? (globalThis as any).crypto : undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  return `b3-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** `<instanceId>:<windowId>` — durable ownership, never a secret. */
export function meetingApplyOwner(): string {
  if (!meetingApplyInstanceId) meetingApplyInstanceId = randomExecutionId();
  const windowId =
    typeof window !== 'undefined' && window.name ? String(window.name) : 'window';
  return `${meetingApplyInstanceId}:${windowId}`;
}

function unknownOutcome(message: string): ApplyProposalResult {
  // Deliberately does NOT contain the `wasApplied()` contract sentence: UNKNOWN
  // is not a claim that nothing was written, and it is never retried.
  return { ok: false, status: 'unknown', message };
}

const MEETING_LIFECYCLE_STATE_CODES: Record<string, string> = {
  PROJECT_FROZEN: 'the project is frozen',
  PROJECT_CLOSED: 'the project is closed',
  PROJECT_FINISHED: 'the project is archived, completed or cancelled',
  PROJECT_UNKNOWN: "the project's lifecycle state is unrecognised",
};

/**
 * M1 — high-impact approval guard for a meeting proposal.
 *
 * An approved proposal is EXEMPT from re-approval by ORIGIN (`approved-proposal`),
 * but that exemption must never carry a tool the application classifies as
 * requiring its own separate high-impact confirmation. `create_task` is not
 * gated, so this is a no-op for the v1 allowlist; it exists so a future
 * allowlisted action cannot bypass the policy by arriving through a proposal.
 *
 * Returns the refusal reason, or `null` when the action is permitted.
 */
export function meetingProposalHighImpactRefusal(
  toolName: string,
  args: Record<string, unknown>,
): string | null {
  if (!requiresHumanApproval(toolName, args)) return null;
  return 'the approved action requires a separate high-impact approval, which a meeting proposal cannot supply';
}

async function expirePendingMeetingProposal(proposalId: string, reason: string): Promise<boolean> {
  try {
    return await ipc.atlasMeetingProposal.expire(proposalId, 'pending', '', reason);
  } catch (e) {
    appWarn('[Proposals]', 'Could not expire a pending meeting proposal', {
      proposalId,
      error: String(e),
    });
    return false;
  }
}

async function expireClaimedMeetingProposal(
  proposalId: string,
  claimToken: string,
  reason: string,
): Promise<boolean> {
  try {
    return await ipc.atlasMeetingProposal.expire(proposalId, 'approved', claimToken, reason);
  } catch (e) {
    appWarn('[Proposals]', 'Could not expire a claimed meeting proposal', {
      proposalId,
      error: String(e),
    });
    return false;
  }
}

async function failClaimedMeetingProposal(
  proposalId: string,
  claimToken: string,
  reason: string,
  resultType = '',
  resultId = '',
  resultSummary = '',
): Promise<boolean> {
  try {
    return await ipc.atlasMeetingProposal.fail(
      proposalId,
      claimToken,
      reason,
      resultType,
      resultId,
      resultSummary,
    );
  } catch (e) {
    appWarn('[Proposals]', 'Could not mark a claimed meeting proposal failed', {
      proposalId,
      error: String(e),
    });
    return false;
  }
}

async function readProjectForMeetingApply(projectId: string): Promise<any | null> {
  return (await tauriAdapter.invoke<any>('project:get', { id: projectId })) ?? null;
}

async function meetingOutcomeOrUnknown(
  proposalId: string,
): Promise<MeetingProposalOutcome | null> {
  try {
    return await ipc.atlasMeetingProposal.outcome(proposalId);
  } catch (e) {
    appError('[Proposals]', 'The authoritative meeting-proposal outcome could not be read', {
      proposalId,
      error: String(e),
    });
    return null;
  }
}

function appliedMeetingMessage(outcome: MeetingProposalOutcome): string {
  const title = outcome.linkedTaskTitle || outcome.resultSummary || 'the task';
  const edited =
    Boolean(outcome.resultSummary) &&
    Boolean(outcome.linkedTaskTitle) &&
    outcome.resultSummary !== outcome.linkedTaskTitle;
  return `Applied — task "${title}"${edited ? ' (the task has been edited since it was created)' : ''}.`;
}

/**
 * A pre-claim refusal that COULD NOT expire the row (the CAS was lost to a
 * concurrent actor) must report the actual state, never "expired". If another
 * attempt already applied it, that is the truth and the link is the proof.
 */
async function preClaimRefusalResult(
  proposalId: string,
  reason: string,
  expired: boolean,
): Promise<ApplyProposalResult> {
  if (expired) {
    return {
      ok: false,
      status: 'expired',
      message: `Not applied — ${reason}. Nothing was changed.`,
    };
  }
  const outcome = await meetingOutcomeOrUnknown(proposalId);
  if (!outcome) {
    return unknownOutcome(
      'The proposal changed while it was being checked, and its current state could not be read. Nothing will be retried automatically.',
    );
  }
  if (outcome.status === 'applied' && outcome.linkedTaskId) {
    if (
      outcome.linkedTaskProjectId &&
      outcome.proposalProjectId &&
      outcome.linkedTaskProjectId !== outcome.proposalProjectId
    ) {
      return {
        ok: false,
        status: 'conflict',
        message:
          'The task link points at a different project than the proposal, which is a data fault. Inspect the project; nothing was retried.',
      };
    }
    return { ok: true, status: 'applied', message: appliedMeetingMessage(outcome) };
  }
  if (outcome.linkedTaskId) {
    return {
      ok: false,
      status: 'conflict',
      message: `The proposal is ${outcome.status} but carries a task link (${outcome.linkedTaskId}), which is a data fault. Inspect the project; nothing was retried.`,
    };
  }
  return {
    ok: false,
    status: outcome.status,
    message: `Not applied — ${reason}; the proposal is ${outcome.status}. Nothing was changed by this attempt.`,
  };
}

/**
 * A failed post-claim CAS (INV-C5) is never reported as the transition we tried
 * to make. Re-read the authoritative row: if another actor changed it, report
 * their state. `null` means the row is still ours and the caller must not claim
 * a terminal state.
 */
async function reclassifyAfterCasMiss(
  proposalId: string,
  claimToken: string,
  execResult: any,
): Promise<ApplyProposalResult | null> {
  const actual = await meetingOutcomeOrUnknown(proposalId);
  if (!actual) {
    return unknownOutcome(
      'The proposal changed while its state was being recorded, and its current state could not be read. Nothing will be retried automatically.',
    );
  }
  if (actual.status === 'approved' && actual.claimToken === claimToken) return null;
  return classifyMeetingOutcome(proposalId, claimToken, actual, execResult);
}

/**
 * The §4.3 classification. `execResult` is the executor's result when it
 * returned; `null` means it threw or no execution was attempted.
 */
async function classifyMeetingOutcome(
  proposalId: string,
  claimToken: string,
  outcome: MeetingProposalOutcome,
  execResult: any,
): Promise<ApplyProposalResult> {
  if (outcome.status === 'applied') {
    if (!outcome.linkedTaskId) {
      return {
        ok: false,
        status: 'conflict',
        message:
          'The proposal is recorded as applied but carries no task link, so the task cannot be proven. Inspect the project; this was not retried automatically.',
      };
    }
    if (
      outcome.linkedTaskProjectId &&
      outcome.proposalProjectId &&
      outcome.linkedTaskProjectId !== outcome.proposalProjectId
    ) {
      return {
        ok: false,
        status: 'conflict',
        message:
          'The task link points at a different project than the proposal, which is a data fault. Inspect the project; this was not retried automatically.',
      };
    }
    const message = appliedMeetingMessage(outcome);
    recordMeetingProposalReceipt(outcome, 'applied', message, outcome.linkedTaskId);
    return { ok: true, status: 'applied', message };
  }
  // A link with any other terminal status is a data fault, never a normal
  // failure: the task exists, so "not applied" would be a lie.
  if (outcome.linkedTaskId) {
    return {
      ok: false,
      status: 'conflict',
      message: `The proposal is recorded as ${outcome.status} but carries a task link (${outcome.linkedTaskId}), which is a data fault. Inspect the project; this was not retried automatically.`,
    };
  }
  if (outcome.status === 'failed') {
    if (outcome.resultType === 'existing' && outcome.resultId) {
      const message = `Not created — already represented by task "${outcome.resultSummary || outcome.resultId}". Nothing was changed.`;
      recordMeetingProposalReceipt(outcome, 'existing', message, outcome.resultId);
      return {
        ok: false,
        status: 'failed',
        message,
      };
    }
    const message = `Not applied — ${outcome.failureReason || 'the transaction did not commit; no task exists'}. Nothing was changed.`;
    recordMeetingProposalReceipt(outcome, 'failed', message, '');
    return {
      ok: false,
      status: 'failed',
      message,
    };
  }
  if (outcome.status === 'expired') {
    return {
      ok: false,
      status: 'expired',
      message: `Not applied — ${outcome.failureReason || 'its source changed after it was approved'}. Nothing was changed.`,
    };
  }
  if (outcome.status === 'denied') {
    return { ok: false, status: 'denied', message: 'That action was declined. Nothing was changed.' };
  }
  if (outcome.status === 'pending') {
    return {
      ok: false,
      status: 'pending',
      message: 'Not applied — the proposal is still pending; the claim did not take effect. Nothing was changed.',
    };
  }

  // `approved` with no link. Another attempt's live claim is never failed.
  if (outcome.claimToken !== claimToken) {
    return {
      ok: false,
      status: 'approved',
      message:
        'This action is being applied by another attempt, so this attempt changed nothing. Check the proposal again before retrying.',
    };
  }

  const code = String(execResult?.metadata?.outcomeCode ?? '');
  const lifecycleReason = MEETING_LIFECYCLE_STATE_CODES[code];
  if (lifecycleReason) {
    const expired = await expireClaimedMeetingProposal(proposalId, claimToken, lifecycleReason);
    if (!expired) {
      const actual = await reclassifyAfterCasMiss(proposalId, claimToken, execResult);
      if (actual) return actual;
      return unknownOutcome(
        'The proposal changed while the lifecycle refusal was being recorded. Nothing will be retried automatically.',
      );
    }
    return {
      ok: false,
      status: 'expired',
      message: `Not applied — ${lifecycleReason}; nothing was created. Nothing was changed.`,
    };
  }
  if (code === 'PROJECT_UNREADABLE') {
    return unknownOutcome(
      'I could not read the project’s state, so I cannot confirm whether the task was created. Nothing will be retried automatically — open the project and check.',
    );
  }
  // ── Sandbox is a DISPATCH refusal, not an unrelated transaction failure ───
  // §4.5: a pre-handler scope refusal is a proven no-write, so the row becomes
  // failed/result_type='' — but the cause must be named so the user is not told
  // the transaction failed for an unexplained reason.
  if (execResult?.metadata?.sandboxBlocked === true) {
    const reason = 'Sandbox mode blocked the task write; no task exists';
    const failed = await failClaimedMeetingProposal(proposalId, claimToken, reason);
    if (!failed) {
      const actual = await reclassifyAfterCasMiss(proposalId, claimToken, execResult);
      if (actual) return actual;
      return unknownOutcome(
        'The proposal changed while the Sandbox refusal was being recorded. Nothing will be retried automatically.',
      );
    }
    const message =
      'Not applied — Sandbox mode blocked the task write, so no task exists. Switch to Supervised or Autonomous mode and get a fresh approval. Nothing was changed.';
    recordMeetingProposalReceipt(outcome, 'failed', message, '');
    return {
      ok: false,
      status: 'failed',
      message,
    };
  }
  if (execResult?.metadata?.skipped === true && execResult?.metadata?.existingId) {
    const failed = await failClaimedMeetingProposal(
      proposalId,
      claimToken,
      'not created — already represented by an existing task',
      'existing',
      String(execResult.metadata.existingId),
      String(execResult.metadata.existingTitle ?? ''),
    );
    if (!failed) {
      const actual = await reclassifyAfterCasMiss(proposalId, claimToken, execResult);
      if (actual) return actual;
      return unknownOutcome(
        'The proposal changed while the duplicate refusal was being recorded. Nothing will be retried automatically.',
      );
    }
    const message = `Not created — already represented by task ${execResult.metadata.existingTitle || execResult.metadata.existingId}. Nothing was changed.`;
    recordMeetingProposalReceipt(
      outcome,
      'existing',
      message,
      String(execResult.metadata.existingId),
    );
    return {
      ok: false,
      status: 'failed',
      message,
    };
  }

  const failed = await failClaimedMeetingProposal(
    proposalId,
    claimToken,
    'the transaction did not commit; no task exists',
  );
  if (!failed) {
    const actual = await reclassifyAfterCasMiss(proposalId, claimToken, execResult);
    if (actual) return actual;
    return unknownOutcome(
      'The proposal changed while the no-write result was being recorded. Nothing will be retried automatically.',
    );
  }
  const message =
    'Not applied — the transaction did not commit; no task exists. Nothing was changed.';
  recordMeetingProposalReceipt(outcome, 'failed', message, '');
  return {
    ok: false,
    status: 'failed',
    message,
  };
}

/**
 * M2 — the Activity receipt for a TERMINAL meeting-apply outcome.
 *
 * Only APPLIED, FAILED and the duplicate/existing refusal are receipted (the
 * approved contract's three outcomes). Correlation is meeting-scoped and the
 * source is the proposal; the occurrence id is deterministic, so repeated
 * observations collapse onto one ledger row through the existing
 * `eventType|sourceId|occurrenceId` dedupe key.
 *
 * Non-fatal by construction: this runs AFTER the authoritative classification
 * (and therefore after the atomic transaction) and swallows every failure. An
 * Activity outage must never turn a committed APPLIED result into FAILED or
 * UNKNOWN.
 */
function recordMeetingProposalReceipt(
  outcome: MeetingProposalOutcome,
  occurrence: 'applied' | 'failed' | 'existing',
  summary: string,
  entityId: string,
): void {
  try {
    recordAtlasActivity({
      eventType: occurrence === 'applied' ? 'mission.action_applied' : 'mission.action_failed',
      projectId: outcome.proposalProjectId,
      title:
        occurrence === 'applied'
          ? 'An approved meeting action was applied'
          : occurrence === 'existing'
            ? 'An approved meeting action was not created — already represented'
            : 'An approved meeting action could not be applied',
      summary,
      sourceType: 'proposal',
      sourceId: outcome.proposalId,
      entityType: 'task',
      entityId,
      occurrenceId: occurrence,
      correlationId: `meeting:${outcome.sourceMeetingId}`,
    });
  } catch (e) {
    appWarn('[Proposals]', 'Could not record a meeting proposal Activity receipt (non-fatal)', {
      proposalId: outcome.proposalId,
      occurrence,
      error: String(e),
    });
  }
}

async function applyMeetingProposal(
  initial: AtlasActionProposal,
  options?: ApplyProposalOptions,
): Promise<ApplyProposalResult> {
  const proposalId = initial.id;
  if (initial.status !== 'pending') {
    return {
      ok: false,
      status: initial.status,
      message: `That action is already ${initial.status}.`,
    };
  }

  const projectId = String(initial.projectId ?? '').trim();
  if (!projectId) {
    const expired = await expirePendingMeetingProposal(
      proposalId,
      'the proposal project is no longer recorded',
    );
    return preClaimRefusalResult(
      proposalId,
      'the proposal project is no longer recorded',
      expired,
    );
  }
  const reviewProjectId = String(options?.reviewProjectId ?? '').trim();
  if (!reviewProjectId) {
    return {
      ok: false,
      status: 'refused',
      message:
        'This meeting proposal must be applied from its review surface. Nothing was changed.',
    };
  }
  if (reviewProjectId !== projectId) {
    return {
      ok: false,
      status: 'refused',
      message: 'This proposal belongs to another project. Nothing was changed.',
    };
  }
  if (initial.toolName !== 'create_task' || initial.actionType !== 'create_task') {
    const reason = 'the approved action is not a meeting task creation';
    const expired = await expirePendingMeetingProposal(proposalId, reason);
    return preClaimRefusalResult(proposalId, reason, expired);
  }

  let frozen: Record<string, unknown>;
  try {
    const parsed = JSON.parse(initial.toolArgs || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
    frozen = parsed as Record<string, unknown>;
  } catch {
    const reason = 'the stored action arguments are unreadable';
    const expired = await expirePendingMeetingProposal(proposalId, reason);
    return preClaimRefusalResult(proposalId, reason, expired);
  }
  for (const key of Object.keys(frozen)) {
    if (!MEETING_TASK_FIELDS.has(key)) {
      const reason = 'the stored action carries a field outside the meeting task allowlist';
      const expired = await expirePendingMeetingProposal(proposalId, reason);
      return preClaimRefusalResult(proposalId, reason, expired);
    }
  }
  // ── M1 — high-impact approval guard (before claim) ───────────────────────
  // The approved-proposal origin exemption is not a high-impact approval. A
  // gated action is refused and the pending row expired, never claimed.
  const highImpactReason = meetingProposalHighImpactRefusal(initial.toolName, frozen);
  if (highImpactReason) {
    const expired = await expirePendingMeetingProposal(proposalId, highImpactReason);
    return preClaimRefusalResult(proposalId, highImpactReason, expired);
  }
  const frozenProject = frozen.projectId == null ? projectId : String(frozen.projectId).trim();
  if (frozenProject !== projectId) {
    const reason = 'the approved action names a different project';
    const expired = await expirePendingMeetingProposal(proposalId, reason);
    return preClaimRefusalResult(proposalId, reason, expired);
  }
  const title = String(frozen.title ?? '').trim();
  if (!title) {
    const reason = 'the approved action has no task title';
    const expired = await expirePendingMeetingProposal(proposalId, reason);
    return preClaimRefusalResult(proposalId, reason, expired);
  }
  // P3 is present by injection and checked above; never spread-overwrite it.
  const effectiveArgs: Record<string, unknown> = { ...frozen, projectId };

  // ── Pre-claim authority (a live read, not transaction protection) ─────────
  let preProject: any;
  try {
    preProject = await readProjectForMeetingApply(projectId);
  } catch (e) {
    appWarn('[Proposals]', 'Could not read the meeting proposal project before claiming', {
      proposalId,
      error: String(e),
    });
    return unknownOutcome(
      'I could not read the project to confirm this action may be applied, so I did not claim it. Nothing will be retried automatically.',
    );
  }
  if (!preProject) {
    const reason = 'the proposal project no longer exists';
    const expired = await expirePendingMeetingProposal(proposalId, reason);
    return preClaimRefusalResult(proposalId, reason, expired);
  }
  const preAuthority = projectAuthority(preProject);
  if (!preAuthority.canApplyMutation) {
    const reason = lifecycleExpiryReason(preAuthority.reason);
    const expired = await expirePendingMeetingProposal(proposalId, reason);
    return preClaimRefusalResult(proposalId, reason, expired);
  }

  // ── Claim (owner/token/lease are trusted context, never model args) ───────
  const owner = meetingApplyOwner();
  const claimToken = randomExecutionId();
  const claimedAt = Date.now();
  const leaseUntil = claimedAt + MEETING_APPLY_LEASE_MS;
  activeMeetingClaims.add(claimToken);
  let claimed = false;
  try {
    claimed = await ipc.atlasMeetingProposal.claim(proposalId, owner, claimToken, leaseUntil);
  } catch (e) {
    // The claim may have committed and the response may be lost. No dispatch has
    // happened, so no task can exist; read the outcome before classifying.
    appWarn('[Proposals]', 'The meeting claim response was lost', {
      proposalId,
      error: String(e),
    });
    const outcome = await meetingOutcomeOrUnknown(proposalId);
    activeMeetingClaims.delete(claimToken);
    if (!outcome) {
      return unknownOutcome(
        'I could not confirm whether the proposal was claimed, so I did not run it. Nothing will be retried automatically.',
      );
    }
    return classifyMeetingOutcome(proposalId, claimToken, outcome, null);
  }
  if (!claimed) {
    activeMeetingClaims.delete(claimToken);
    const actual = await ipc.atlasProposal.get(proposalId).catch(() => null);
    if (!actual) {
      return unknownOutcome(
        'The proposal could not be claimed and its current state could not be read. Nothing will be retried automatically.',
      );
    }
    return {
      ok: false,
      status: actual.status,
      message: `That action is already ${actual.status}.`,
    };
  }

  try {
    const claimedProposal = await ipc.atlasProposal.get(proposalId).catch(() => null);
    if (
      !claimedProposal ||
      claimedProposal.status !== 'approved' ||
      claimedProposal.claimToken !== claimToken
    ) {
      const outcome = await meetingOutcomeOrUnknown(proposalId);
      if (!outcome) {
        return unknownOutcome(
          'The claim did not take effect and its state could not be read. Nothing will be retried automatically.',
        );
      }
      return classifyMeetingOutcome(proposalId, claimToken, outcome, null);
    }

    // ── Post-claim revalidation and the exact authorised snapshot ───────────
    let project: any;
    try {
      project = await readProjectForMeetingApply(projectId);
    } catch (e) {
      appWarn('[Proposals]', 'Could not re-read the project after claiming', {
        proposalId,
        error: String(e),
      });
      return unknownOutcome(
        'I could not re-read the project after claiming this action, so I did not execute it. Nothing will be retried automatically.',
      );
    }
    if (!project) {
      const reason = 'the proposal project no longer exists';
      const expired = await expireClaimedMeetingProposal(proposalId, claimToken, reason);
      if (!expired) {
        const actual = await reclassifyAfterCasMiss(proposalId, claimToken, null);
        if (actual) return actual;
        return unknownOutcome(
          'The proposal changed while the missing project was being recorded. Nothing will be retried automatically.',
        );
      }
      return {
        ok: false,
        status: 'expired',
        message: `Not applied — ${reason}. Nothing was changed.`,
      };
    }
    const authority = projectAuthority(project);
    if (!authority.canApplyMutation) {
      const reason = lifecycleExpiryReason(authority.reason);
      const expired = await expireClaimedMeetingProposal(proposalId, claimToken, reason);
      if (!expired) {
        const actual = await reclassifyAfterCasMiss(proposalId, claimToken, null);
        if (actual) return actual;
        return unknownOutcome(
          'The proposal changed while the lifecycle refusal was being recorded. Nothing will be retried automatically.',
        );
      }
      return {
        ok: false,
        status: 'expired',
        message: `Not applied — ${reason}. Nothing was changed.`,
      };
    }
    const snapshot = {
      lifecycle: lifecycleOf(project),
      status: String(project.status ?? ''),
      changedAt:
        typeof project.lifecycleChangedAt === 'number' ? project.lifecycleChangedAt : null,
    };

    if (Date.now() - claimedAt > MEETING_DISPATCH_BOUND_MS) {
      const reason = 'the claim expired before dispatch; no task exists';
      const failed = await failClaimedMeetingProposal(proposalId, claimToken, reason);
      if (!failed) {
        const actual = await reclassifyAfterCasMiss(proposalId, claimToken, null);
        if (actual) return actual;
        return unknownOutcome(
          'The claim expired but the failure could not be recorded. Nothing will be retried automatically.',
        );
      }
      return {
        ok: false,
        status: 'failed',
        message: `Not applied — ${reason}. Nothing was changed.`,
      };
    }

    let dispatched = false;
    try {
      dispatched = await ipc.atlasMeetingProposal.dispatch(proposalId, claimToken, leaseUntil);
    } catch (e) {
      appWarn('[Proposals]', 'The dispatch marker response was lost', {
        proposalId,
        error: String(e),
      });
      const outcome = await meetingOutcomeOrUnknown(proposalId);
      if (!outcome) {
        return unknownOutcome(
          'I could not confirm the dispatch state, so I did not execute the task. Nothing will be retried automatically.',
        );
      }
      return classifyMeetingOutcome(proposalId, claimToken, outcome, null);
    }
    if (!dispatched) {
      // The CAS said this attempt does not own an un-dispatched live claim.
      // NEVER execute; read the authoritative state.
      const outcome = await meetingOutcomeOrUnknown(proposalId);
      if (!outcome) {
        return unknownOutcome(
          'The dispatch did not take effect and its state could not be read. Nothing will be retried automatically.',
        );
      }
      return classifyMeetingOutcome(proposalId, claimToken, outcome, null);
    }

    // ── ONE executor, the same canonical create_task ────────────────────────
    let execResult: any = null;
    try {
      execResult = await toolExecutor.execute(
        { id: `meeting_proposal_${proposalId}`, name: 'create_task', args: effectiveArgs },
        {
          sessionId: 'meeting-proposal',
          projectId,
          aiSource: 'atlas',
          mutationAuthority: createSystemAuthority({
            subsystem: 'approved-proposal',
            projectId,
            tools: ['create_task'],
            oneShot: true,
            boundArgs: effectiveArgs,
          }),
          correlationId: proposalCorrelationId(initial),
          // TRUSTED internal context. Never sourced from the model or tool args.
          proposalApplicationId: proposalId,
          proposalClaimToken: claimToken,
          proposalExpectedLifecycle: snapshot.lifecycle,
          proposalExpectedProjectStatus: snapshot.status,
          proposalExpectedLifecycleChangedAt: snapshot.changedAt,
          proposalAuthorityCanApplyMutation: true,
          proposalReviewProjectId: reviewProjectId,
        } as any,
      );
    } catch (e) {
      // A throw AFTER a commit is exactly the case the outcome read exists for.
      appWarn('[Proposals]', 'The meeting task executor threw; reading the outcome', {
        proposalId,
        error: String(e),
      });
    }

    const outcome = await meetingOutcomeOrUnknown(proposalId);
    if (!outcome) {
      return unknownOutcome(
        'I could not confirm whether the task was created. Nothing will be retried automatically — open the project and check before trying again.',
      );
    }
    return classifyMeetingOutcome(proposalId, claimToken, outcome, execResult);
  } finally {
    activeMeetingClaims.delete(claimToken);
  }
}

/**
 * Bounded interruption recovery for one meeting. It re-reads `approved` rows and
 * reconciles a link to `applied`, skips a live claim, and fails only a claim
 * whose lease has already expired with no link. It NEVER executes `create_task`.
 *
 * Call it from a review surface on load; it is not an automatic retry.
 */
export async function recoverMeetingProposals(
  meetingId: string,
): Promise<MeetingProposalRecoveryResult | null> {
  try {
    return await ipc.atlasMeetingProposal.recover(
      meetingId,
      meetingApplyOwner(),
      Array.from(activeMeetingClaims),
    );
  } catch (e) {
    appError('[Proposals]', 'Could not recover meeting proposals', {
      meetingId,
      error: String(e),
    });
    return null;
  }
}

/**
 * Approve AND apply one proposal. The two are separated on purpose (§30):
 * approval is a state transition; application is only claimed once
 * `wasApplied()` proves the write landed.
 *
 * `claim()` is the exactly-once gate — a double-click, a reload or a retried
 * callback gets `false` and must not execute.
 */
export async function approveAndApplyProposal(
  proposalId: string,
  options?: ApplyProposalOptions,
): Promise<ApplyProposalResult> {
  try {
    const proposal = await ipc.atlasProposal.get(proposalId);
    if (!proposal) return { ok: false, status: 'missing', message: 'That action proposal no longer exists.' };

    // ── Meeting proposals have their own B3 P-9 apply path ─────────────────
    //
    // They are NOT Missions and NOT communications: no `claim()`, no
    // `markApplied()`, no Mission lookup. `applyMeetingProposal` uses the
    // meeting-specific claim/lease/dispatch/receipt and the ONE executor.
    if (proposal.sourceKind === 'meeting') {
      return applyMeetingProposal(proposal, options);
    }

    if (proposal.status !== 'pending') {
      return { ok: false, status: proposal.status, message: `That action is already ${proposal.status}.` };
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
      // A create whose row ALREADY EXISTS is not a failed write and must not be
      // reported as one: the register's own duplicate guard refused to make a
      // second copy, which is the desired outcome. The proposal leaves the
      // pending queue with that truthful reason, and the batch reports it as
      // "already recorded" rather than a failure.
      const resultMeta = (result.metadata ?? {}) as Record<string, unknown>;
      if (
        resultMeta.skipped === true &&
        (resultMeta.reason === 'duplicate' ||
          resultMeta.reason === 'similar_exists' ||
          resultMeta.reason === 'duplicate_note')
      ) {
        await ipc.atlasProposal.markFailed(
          proposalId,
          'the record already exists — nothing was duplicated'
        );
        return {
          ok: false,
          status: 'existing',
          message: 'The record already exists; nothing was duplicated.',
        };
      }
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
 * Set a pending proposal aside without deciding it.
 *
 * A review of a large change set needs "not now" as a first-class outcome: the
 * alternative is either approving work nobody reviewed or rejecting it for good
 * because it is inconvenient to leave in the list. It performs NO mutation to a
 * project register, and [`restoreProposal`] puts it back in the same queue.
 */
export async function deferProposal(proposalId: string): Promise<boolean> {
  try {
    const proposal = await ipc.atlasProposal.get(proposalId).catch(() => null);
    const deferred = await ipc.atlasProposal.defer(proposalId);
    if (deferred && proposal?.sourceKind === 'communication') {
      recordAtlasActivity({
        eventType: 'communication.proposal_deferred',
        projectId: proposal.projectId,
        title: 'A proposed update was set aside',
        summary: proposal.reason || '',
        sourceType: 'proposal',
        sourceId: proposalId,
        entityType: proposal.targetType,
        entityId: proposal.targetId,
        occurrenceId: 'deferred',
      });
    }
    return deferred;
  } catch (e) {
    appError('[Proposals]', 'Could not defer a proposal', { proposalId, error: String(e) });
    return false;
  }
}

/** Return a deferred proposal to the pending queue. */
export async function restoreProposal(proposalId: string): Promise<boolean> {
  try {
    return await ipc.atlasProposal.restore(proposalId);
  } catch (e) {
    appError('[Proposals]', 'Could not restore a proposal', { proposalId, error: String(e) });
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
