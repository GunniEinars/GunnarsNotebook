/**
 * THE authoritative read behind a current-state question.
 *
 * This is not a second query engine. It calls the SAME source commands the
 * existing tools and the assistant state block already use:
 *
 *   commitments → `scheduled_intent_list`  (what `list_reminders` reads)
 *   tasks       → `task:list`              (what `list_tasks` reads)
 *   proposals   → `atlas_proposal_list`    (what the proposal UI reads)
 *
 * Scope follows the conversation's own project binding exactly:
 *
 *   project binding  → that project's rows only. A different project's Mission
 *                      is never evidence for this project.
 *   no binding       → portfolio scope, and the block SAYS so.
 *   "this project" without a binding → `ok:false, scope:'unknown'`. The answer
 *                      must ask which project, never widen.
 *
 * A failed read is `ok:false`, never an empty row set. That distinction is the
 * whole point: `[]` says "the application looked and found none"; a failure says
 * "the application could not look".
 */

import { tauriAdapter } from '../tauriAdapter';
import { ipc } from '../ipc';
import { isMission, isTerminalMissionStatus } from '../autonomousAgent/missions';
import {
  deriveCommitmentTruth,
  readCommitmentRuntimeSnapshot,
  type CommitmentRuntimeSnapshot,
} from '../autonomousAgent/commitmentStatus';
import { isCompletedTask, isOpenTask, isOverdueTask } from '../taskStatus';
import type { ScheduledIntent } from '../bindings';
import {
  detectStateQuestions,
  type StateDomain,
  type StateEvidence,
  type StateFact,
  type StateQuestion,
} from '../atlasRuntime/stateQuestion';

export interface StateQuestionEvidence {
  question: StateQuestion;
  evidence: StateEvidence | null;
}

/**
 * Scope facts the caller already established for the turn.
 *
 * `scopeUnverified` means the surface/conversation supplied a project that could
 * not be validated against the live project list. The turn's own dispatch is
 * withheld for that case, and a state READ must fail closed too: reading the
 * portfolio would silently answer a project question with other projects'
 * records. Unknown is never widened.
 */
export interface StateReadScope {
  projectId?: string;
  scopeUnverified?: boolean;
}

const NON_TERMINAL_TASK_STATUSES = new Set(['todo', 'in-progress', 'review', 'blocked']);

function safeReason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? '');
  return text.replace(/\s+/gu, ' ').trim().slice(0, 140) || 'unknown read failure';
}

function labelOf(value: unknown, max = 90): string {
  return String(value ?? '').replace(/\s+/gu, ' ').trim().slice(0, max);
}

function lifecycleAllows(row: ScheduledIntent, qualifier: StateQuestion['qualifier']): boolean {
  const status = String(row.status ?? '');
  const cancelled = status === 'cancelled';
  const expired = status === 'expired';
  const paused = status === 'paused';
  const pending = status === 'pending' || status === 'claimed';
  const completed = isMission(row) && isTerminalMissionStatus(String(row.missionStatus ?? ''));

  switch (qualifier) {
    case 'cancelled':
      return cancelled;
    case 'completed':
      return completed;
    case 'active':
      return pending && !completed;
    case 'pending':
      return pending;
    case 'open':
      return !cancelled && !expired && !completed;
    case 'overdue': {
      if (cancelled || expired || completed) return false;
      const due = Number(row.missionDeadlineAt ?? row.fireAt ?? 0);
      return due > 0 && due < Date.now();
    }
    case 'any':
    default:
      return !cancelled && !expired && !completed && !paused;
  }
}

/** The substrate's own discriminator, in one place. */
export function commitmentKindOf(row: ScheduledIntent): 'mission' | 'watch' | 'reminder' {
  if (isMission(row)) return 'mission';
  if (String(row.triggerKind ?? '') === 'event') return 'watch';
  return 'reminder';
}

/** Pure, so a cancelled Mission can never leak into an "active" answer. */
export function filterCommitmentsForQualifier(
  rows: ScheduledIntent[],
  qualifier: StateQuestion['qualifier'],
): ScheduledIntent[] {
  return rows.filter((row) => lifecycleAllows(row, qualifier));
}

/** Pure and exported for the guard tests: one row → one fact, never re-labelled. */
export function commitmentFact(
  row: ScheduledIntent,
  runtime?: CommitmentRuntimeSnapshot,
): StateFact {
  const truth = runtime ? deriveCommitmentTruth(row, runtime) : null;
  // Only a SAVED row needs the dormancy explanation. A terminal row's status is
  // already the whole truth, and repeating "the Mission completed" beside
  // "Completed" is noise.
  const inactiveNote =
    truth && truth.activation === 'saved' ? truth.reasonSentence : '';

  if (commitmentKindOf(row) === 'mission') {
    const lifecycle = String(row.status ?? '');
    // A cancelled/paused Mission can still carry `missionStatus: 'active'` (the
    // outcome state and the lifecycle are separate columns). The visible status
    // must be the lifecycle one, so a cancelled Mission is never described as
    // active — the exact conflation this block exists to prevent.
    const persistedStatus =
      lifecycle === 'cancelled' || lifecycle === 'expired' || lifecycle === 'paused'
        ? lifecycle
        : String(row.missionStatus || lifecycle || 'active');
    // P1-03 — pending is not the same as being evaluated. When the live runtime
    // says this Mission is not running, the FACT must say so; otherwise JARVIS
    // reads "active" and tells the user it is being monitored.
    const status = truth && !truth.active ? truth.label : persistedStatus;
    const detail = [
      labelOf(row.missionObjective, 80) || labelOf(row.missionKind, 40),
      inactiveNote,
    ]
      .filter(Boolean)
      .join(' — ');
    return {
      kind: 'mission',
      label: labelOf(row.title) || labelOf(row.missionObjective) || 'Untitled Mission',
      status,
      detail: detail || undefined,
    };
  }
  if (commitmentKindOf(row) === 'watch') {
    return {
      kind: 'watch',
      label: labelOf(row.title) || 'Untitled watch',
      status: truth && !truth.active ? truth.label : String(row.status ?? 'pending'),
      detail: [labelOf(row.eventType, 60) || 'event', inactiveNote].filter(Boolean).join(' — '),
    };
  }
  return {
    kind: 'reminder',
    label: labelOf(row.title) || 'Untitled reminder',
    status: truth && !truth.active ? truth.label : String(row.status ?? 'pending'),
    detail: inactiveNote || undefined,
  };
}

function taskFact(task: Record<string, unknown>): StateFact {
  return {
    kind: 'task',
    label: labelOf(task.title) || 'Untitled task',
    status: String(task.status ?? 'todo'),
  };
}

export async function loadStateEvidence(
  domain: StateDomain,
  question: StateQuestion,
  projectId: string | undefined,
  scopeUnverified = false,
): Promise<StateEvidence> {
  const readAt = Date.now();
  const kind = domain === 'commitments' ? question.kind ?? 'any' : undefined;
  if ((question.projectScoped || scopeUnverified) && !projectId) {
    return {
      domain,
      kind,
      ok: false,
      scope: 'unknown',
      readAt,
      matches: [],
      total: 0,
      qualifier: question.qualifier,
      reason: scopeUnverified
        ? 'the project scope for this turn could not be verified'
        : 'the question says "this project" but no project is established',
    };
  }

  const scope: StateEvidence['scope'] = projectId ? 'project' : 'portfolio';

  try {
    if (domain === 'commitments') {
      const rows =
        (await ipc.scheduledIntent.list<ScheduledIntent[]>(projectId, undefined)) ?? [];
      const matching = filterCommitmentsForQualifier(rows, question.qualifier).filter(
        (row) => !kind || kind === 'any' || commitmentKindOf(row) === kind,
      );
      // The live runtime is part of the FACT: a pending Mission with monitoring
      // OFF is saved, not active. Reading it here keeps the prompt and the guard
      // on the same evidence.
      const runtime = await readCommitmentRuntimeSnapshot();
      return {
        domain,
        kind,
        ok: true,
        scope,
        projectId,
        readAt,
        matches: matching.slice(0, 12).map((row) => commitmentFact(row, runtime)),
        total: rows.length,
        qualifier: question.qualifier,
      };
    }

    if (domain === 'tasks') {
      const rows =
        (await tauriAdapter.invoke<Record<string, unknown>[]>(
          'task:list',
          projectId ? { projectId } : {},
        )) ?? [];
      if (!Array.isArray(rows)) {
        return {
          domain,
          ok: false,
          scope,
          projectId,
          readAt,
          matches: [],
          total: 0,
          qualifier: question.qualifier,
          reason: 'the backend returned an unusable task list',
        };
      }
      const now = Date.now();
      const matching = rows.filter((task) => {
        switch (question.qualifier) {
          case 'open':
          case 'active':
            return isOpenTask(task);
          case 'pending':
            return NON_TERMINAL_TASK_STATUSES.has(String(task.status ?? ''));
          case 'overdue':
            return isOverdueTask(task, now);
          case 'completed':
            return isCompletedTask(task);
          case 'cancelled':
            return String(task.status ?? '') === 'cancelled';
          case 'any':
          default:
            return true;
        }
      });
      return {
        domain,
        ok: true,
        scope,
        projectId,
        readAt,
        matches: matching.slice(0, 12).map(taskFact),
        total: rows.length,
        qualifier: question.qualifier,
      };
    }

    // proposals / pending approvals
    //
    // This read covers PENDING approvals only — that is what the proposal UI
    // lists. A question about completed or cancelled approvals cannot be
    // answered from it, and saying "none" would be the exact failure this module
    // exists to prevent. Refuse the read with a reason instead of returning [].
    const pendingQualifiers = new Set(['any', 'pending', 'open', 'active']);
    if (!pendingQualifiers.has(question.qualifier)) {
      return {
        domain,
        ok: false,
        scope,
        projectId,
        readAt,
        matches: [],
        total: 0,
        qualifier: question.qualifier,
        reason: 'only pending approvals can be read',
      };
    }
    const rows = (await ipc.atlasProposal.list(projectId, 'pending', 50)) ?? [];
    return {
      domain,
      ok: true,
      scope,
      projectId,
      readAt,
      matches: rows.slice(0, 12).map((row) => ({
        kind: 'proposal' as const,
        label:
          labelOf(row.reason) ||
          labelOf(`${row.actionType ?? 'update'} ${row.targetType ?? 'record'}`),
        status: String(row.status ?? 'pending'),
      })),
      total: rows.length,
      qualifier: question.qualifier,
    };
  } catch (error) {
    return {
      domain,
      ok: false,
      scope,
      projectId,
      readAt,
      matches: [],
      total: 0,
      qualifier: question.qualifier,
      reason: safeReason(error),
    };
  }
}

/**
 * Detect and read every current-state question in a message. Empty for ordinary
 * conversation, so general chat pays nothing.
 */
export async function loadStateQuestionEvidence(
  message: string,
  projectId: string | undefined,
  scope: Pick<StateReadScope, 'scopeUnverified'> = {},
): Promise<StateQuestionEvidence[]> {
  const questions = detectStateQuestions(message);
  if (questions.length === 0) return [];
  const out: StateQuestionEvidence[] = [];
  for (const question of questions) {
    try {
      out.push({
        question,
        evidence: await loadStateEvidence(
          question.domain,
          question,
          projectId,
          scope.scopeUnverified === true,
        ),
      });
    } catch {
      out.push({ question, evidence: null });
    }
  }
  return out;
}

/** The verified block for the prompt, or '' when the turn asked nothing. */
export async function buildVerifiedStateBlock(
  message: string,
  projectId: string | undefined,
  scope: Pick<StateReadScope, 'scopeUnverified'> = {},
): Promise<string> {
  const entries = await loadStateQuestionEvidence(message, projectId, scope);
  if (entries.length === 0) return '';
  const { renderStateEvidenceForPrompt } = await import('../atlasRuntime/stateQuestion');
  return entries
    .map(({ question, evidence }) =>
      renderStateEvidenceForPrompt(
        evidence ?? {
          domain: question.domain,
          kind: question.kind,
          ok: false,
          scope: question.projectScoped ? 'unknown' : 'portfolio',
          readAt: Date.now(),
          matches: [],
          total: 0,
          qualifier: question.qualifier,
          reason: 'the current records could not be read',
        },
      ),
    )
    .join('\n\n');
}
