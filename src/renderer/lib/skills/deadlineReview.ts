/**
 * `deadline_review` — Skill 1, deterministic.
 *
 * "Identify overdue and near-term project obligations requiring PM attention."
 * No model call anywhere in this file: the arithmetic is TypeScript, exactly
 * `costEstimate/`'s and `scheduling.ts`'s rule ("computed, never chosen") applied
 * to due-date review. This proves the Skill infrastructure independently of
 * inference before `rfiImpactReview.ts` adds a model call on top of it.
 *
 * Deliberately three registers, not every register with a date (brief §"SKILL 1":
 * "Do not force every register into v1"): tasks, RFIs and deliverables are the
 * ones with genuine PM "obligation due-date" semantics and already have a
 * shared `isOverdueX` predicate to ask rather than a hand-rolled comparison.
 * Calendar events and a portfolio-wide (`scope: 'global'`) rollup are a
 * defensible v2 if asked for — not built speculatively here.
 */

import { z } from 'zod';
import type { SkillDefinition, SkillExecutionContext } from './types';
import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import { isOpenTask, isOverdueTask } from '../taskStatus';
import { isAwaitingResponse, isOverdueRfi } from '../rfiStatus';
import { isOpenDeliverable, isOverdueDeliverable } from '../registerStatus';
import type { Task, Rfi, Deliverable } from '../bindings';

const inputSchema = z.object({
  lookaheadDays: z.number().int().min(1).max(30).default(14),
});
export type DeadlineReviewInput = z.infer<typeof inputSchema>;

const findingSchema = z.object({
  id: z.string(),
  type: z.enum(['task', 'rfi', 'deliverable']),
  label: z.string(),
  dueAt: z.number(),
  daysOverdue: z.number().optional(),
  daysUntil: z.number().optional(),
});
export type DeadlineFinding = z.infer<typeof findingSchema>;

const outputSchema = z.object({
  overdue: z.array(findingSchema),
  upcoming: z.array(findingSchema),
  summary: z.object({
    overdueCount: z.number(),
    upcomingCount: z.number(),
  }),
});
export type DeadlineReviewOutput = z.infer<typeof outputSchema>;

const DAY_MS = 86_400_000;

function taskLabel(t: Task): string {
  return t.title?.trim() || 'Untitled task';
}
export function rfiLabel(r: Rfi): string {
  const ref = r.rfiNo?.trim();
  return ref ? `${ref} — ${r.subject?.trim() || 'Untitled RFI'}` : r.subject?.trim() || 'Untitled RFI';
}
function deliverableLabel(d: Deliverable): string {
  const ref = d.code?.trim();
  return ref ? `${ref} — ${d.title?.trim() || 'Untitled deliverable'}` : d.title?.trim() || 'Untitled deliverable';
}

async function execute(input: DeadlineReviewInput, context: SkillExecutionContext): Promise<DeadlineReviewOutput> {
  const projectId = context.projectId!; // guaranteed by the executor's scope check
  const now = context.now ?? Date.now();
  const horizon = now + input.lookaheadDays * DAY_MS;

  const [tasks, rfis, deliverables] = await Promise.all([
    ipc.task.list(projectId),
    ipc.rfi.list(projectId),
    tauriAdapter.invoke<Deliverable[]>('deliverable_list', { projectId }).catch(() => []),
  ]);

  const overdue: DeadlineFinding[] = [];
  const upcoming: DeadlineFinding[] = [];

  for (const t of tasks ?? []) {
    if (!isOpenTask(t) || typeof t.dueDate !== 'number') continue;
    if (isOverdueTask(t, now)) {
      overdue.push({ id: t.id, type: 'task', label: taskLabel(t), dueAt: t.dueDate, daysOverdue: Math.floor((now - t.dueDate) / DAY_MS) });
    } else if (t.dueDate <= horizon) {
      upcoming.push({ id: t.id, type: 'task', label: taskLabel(t), dueAt: t.dueDate, daysUntil: Math.ceil((t.dueDate - now) / DAY_MS) });
    }
  }

  for (const r of rfis ?? []) {
    if (!isAwaitingResponse(r) || typeof r.responseDue !== 'number') continue;
    if (isOverdueRfi(r, now)) {
      overdue.push({ id: r.id, type: 'rfi', label: rfiLabel(r), dueAt: r.responseDue, daysOverdue: Math.floor((now - r.responseDue) / DAY_MS) });
    } else if (r.responseDue <= horizon) {
      upcoming.push({ id: r.id, type: 'rfi', label: rfiLabel(r), dueAt: r.responseDue, daysUntil: Math.ceil((r.responseDue - now) / DAY_MS) });
    }
  }

  for (const d of deliverables ?? []) {
    if (!isOpenDeliverable(d) || typeof d.plannedDue !== 'number') continue;
    if (isOverdueDeliverable(d, now)) {
      overdue.push({ id: d.id, type: 'deliverable', label: deliverableLabel(d), dueAt: d.plannedDue, daysOverdue: Math.floor((now - d.plannedDue) / DAY_MS) });
    } else if (d.plannedDue <= horizon) {
      upcoming.push({ id: d.id, type: 'deliverable', label: deliverableLabel(d), dueAt: d.plannedDue, daysUntil: Math.ceil((d.plannedDue - now) / DAY_MS) });
    }
  }

  overdue.sort((a, b) => (b.daysOverdue ?? 0) - (a.daysOverdue ?? 0));
  upcoming.sort((a, b) => (a.daysUntil ?? 0) - (b.daysUntil ?? 0));

  return {
    overdue,
    upcoming,
    summary: { overdueCount: overdue.length, upcomingCount: upcoming.length },
  };
}

export const deadlineReviewSkill: SkillDefinition<DeadlineReviewInput, DeadlineReviewOutput> = {
  id: 'deadline_review',
  version: 1,
  name: 'Deadline Review',
  description:
    'Identify overdue and near-term project obligations (tasks, RFIs, deliverables) requiring PM attention. Deterministic — no model call.',
  scope: 'project',
  execution: 'deterministic',
  routingHints: [
    'review the deadlines',
    'deadline review',
    'project deadline review',
    'what is overdue',
    'what deadlines are coming up',
    'yfirferð fresta',
    'frestir / hvað er á tíma',
    'hvað er komið fram yfir tíma',
  ],
  inputSchema,
  outputSchema,
  execute,
};

/** Plain-text rendering for chat / Routine delivery — never a second model call. */
export function renderDeadlineReview(output: DeadlineReviewOutput): string {
  if (output.summary.overdueCount === 0 && output.summary.upcomingCount === 0) {
    return 'No overdue or near-term obligations found across tasks, RFIs and deliverables.';
  }
  const lines: string[] = [];
  if (output.overdue.length > 0) {
    lines.push(`Overdue (${output.overdue.length}):`);
    for (const f of output.overdue) lines.push(`  • [${f.type}] ${f.label} — ${f.daysOverdue}d overdue`);
  }
  if (output.upcoming.length > 0) {
    lines.push(`Due soon (${output.upcoming.length}):`);
    for (const f of output.upcoming) lines.push(`  • [${f.type}] ${f.label} — due in ${f.daysUntil}d`);
  }
  return lines.join('\n');
}
