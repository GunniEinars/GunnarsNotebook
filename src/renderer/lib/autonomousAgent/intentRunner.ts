/**
 * Deferred, conditional follow-up — the thing that turns "I'll note that" into
 * "I'll chase that on Friday".
 *
 * Before schema v25 the app could not act in the future at all. The one
 * future-facing mechanism was `snoozeService`, which is the exact inverse: it
 * HIDES a task from the agent for N days. So "remind me Friday if this is still
 * open" had nowhere to live, and Atlas could only ever act on the present
 * moment — which is a large part of why it kept re-nudging the same task now
 * rather than committing to check later.
 *
 * The condition is evaluated HERE, not in SQL, because what "still open" means
 * for a task is defined by `taskStatus.ts` and there must not be a second
 * opinion about it in the database. An intent whose condition has since cleared
 * is resolved as `expired` with a reason — never fired, and never silently
 * dropped, so the record of what Atlas decided not to do survives.
 */

import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import { isOpenTask } from '../taskStatus';
import { formatDate } from '../dateFormat';
import { appLog, appError } from '../../store/useLogStore';
import { deliverAtlasMessage } from './atlasMessenger';
import type { ScheduledIntent } from '../bindings';
import { isAwaitingResponse } from '../rfiStatus';
import { isOpenDeliverable } from '../registerStatus';
import { nextOccurrence, describeRecurrence, type RoutineRecurrenceRule } from './routineRecurrence';
import { runSkill } from '../skills';
import type { SkillExecutionResult } from '../skills';
import { renderDeadlineReview, type DeadlineReviewOutput } from '../skills/deadlineReview';
import { renderRfiImpactReview, type RfiImpactReviewOutput } from '../skills/rfiImpactReview';
import { domainEventLabel, domainEventEntry, parseEventFilter, type DomainEvent } from './domainEvents';

/** Outcome of one evaluation pass, for logging and tests. */
export interface IntentRunSummary {
  evaluated: number;
  fired: number;
  expired: number;
  failed: number;
  messages: string[];
}

/**
 * Is the condition that justified this reminder still true?
 *
 * Returns `null` when the condition cannot be evaluated (the target row is
 * gone). A missing target means the work it referred to no longer exists, which
 * is a reason to expire the intent, not to fire a reminder about nothing.
 */
async function conditionStillHolds(
  intent: ScheduledIntent,
  now: number
): Promise<{ holds: boolean; why: string }> {
  const target = intent.conditionTargetId?.trim();

  switch (intent.conditionType) {
    case 'always':
      return { holds: true, why: 'unconditional' };

    case 'task_open': {
      if (!target) return { holds: true, why: 'no target recorded — treated as unconditional' };
      const task = await tauriAdapter.invoke<any>('task:get', { id: target }).catch(() => null);
      if (!task) return { holds: false, why: 'the task no longer exists' };
      return isOpenTask(task)
        ? { holds: true, why: `"${task.title}" is still ${task.status}` }
        : { holds: false, why: `"${task.title}" was completed` };
    }

    case 'rfi_unanswered': {
      if (!target) return { holds: true, why: 'no target recorded — treated as unconditional' };
      const rfis = (await tauriAdapter.invoke<any[]>('rfi:list', {}).catch(() => [])) || [];
      const rfi = rfis.find((r) => r.id === target);
      if (!rfi) return { holds: false, why: 'the RFI no longer exists' };
      // A REJECTED or CANCELLED RFI is not awaiting anything. The old check only
      // looked for answered/closed, so a rejected RFI kept its reminder alive for
      // ever — precisely the "nags about finished work" failure this module's
      // expiry rule exists to prevent.
      return isAwaitingResponse(rfi)
        ? { holds: true, why: `${rfi.rfiNo || 'the RFI'} is still ${rfi.status}` }
        : { holds: false, why: `${rfi.rfiNo || 'the RFI'} is ${rfi.status}` };
    }

    case 'deliverable_not_issued': {
      if (!target) return { holds: true, why: 'no target recorded — treated as unconditional' };
      const dels = (await tauriAdapter.invoke<any[]>('deliverable_list', {}).catch(() => [])) || [];
      const del = dels.find((d) => d.id === target);
      if (!del) return { holds: false, why: 'the deliverable no longer exists' };
      // The old set looked for 'issued', which is not a deliverable status at
      // all, and omitted 'delivered', which is — so a DELIVERED deliverable never
      // cleared this condition and the reminder nagged for ever.
      return isOpenDeliverable(del)
        ? { holds: true, why: `"${del.title}" is still ${del.status}` }
        : { holds: false, why: `"${del.title}" is ${del.status}` };
    }

    // ATLAS_EVOLUTION_PLAN.md Delivery 2, §14: the schema anticipated this
    // condition since v25; nothing evaluated it until now. "Becomes true when
    // the referenced event approaches within a threshold" — the threshold
    // lives in `action_payload.thresholdHours` (that column has been opaque
    // JSON since it was added and nothing else reads it, so this is a pure
    // addition, not a repurposing of a value another condition depends on).
    case 'event_upcoming': {
      if (!target) return { holds: true, why: 'no target recorded — treated as unconditional' };
      const event = await tauriAdapter.invoke<any>('event:get', { id: target }).catch(() => null);
      if (!event) return { holds: false, why: 'the linked event no longer exists' };
      const startTime = typeof event.startTime === 'number' ? event.startTime : NaN;
      if (!Number.isFinite(startTime)) {
        return { holds: false, why: `"${event.title}" has no start time recorded` };
      }
      // `now` is the SAME timestamp `runDueIntents(now)` was called with —
      // never a fresh `Date.now()` — so a routine's recurrence calculation
      // and its condition check always agree on "when is now", and the
      // whole evaluation stays reproducible from its inputs in tests.
      if (startTime <= now) return { holds: false, why: `"${event.title}" has already started or passed` };
      const thresholdHours = readEventThresholdHours(intent.actionPayload);
      const withinThreshold = startTime - now <= thresholdHours * 3_600_000;
      return withinThreshold
        ? { holds: true, why: `"${event.title}" is coming up within the next ${thresholdHours}h` }
        : { holds: false, why: `"${event.title}" is still more than ${thresholdHours}h away` };
    }

    default:
      // An unrecognised condition fires rather than being dropped: losing a
      // commitment the user asked for is worse than one redundant reminder.
      return { holds: true, why: `unrecognised condition "${intent.conditionType}" — firing anyway` };
  }
}

const DEFAULT_EVENT_THRESHOLD_HOURS = 24;

/** `action_payload` is opaque JSON; malformed or absent falls back to a sane default rather than throwing. */
function readEventThresholdHours(actionPayload: string): number {
  try {
    const parsed = JSON.parse(actionPayload || '{}');
    const n = Number(parsed?.thresholdHours);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_EVENT_THRESHOLD_HOURS;
  } catch {
    return DEFAULT_EVENT_THRESHOLD_HOURS;
  }
}

/**
 * §11: a Routine's project scope is application-owned state, decided once at
 * creation — it is never re-resolved by name, and a deleted project is never
 * silently reattached elsewhere. This is the ONE check needed to honour that:
 * does the row's own `projectId` still resolve to a real project at all.
 */
async function projectStillExists(projectId: string): Promise<boolean> {
  const project = await tauriAdapter.invoke<any>('project:get', { id: projectId }).catch(() => null);
  return !!project;
}

/** `recurrence_rule` is opaque JSON to the backend; a `routine` row with none or a malformed one cannot be safely rescheduled. */
function parseRecurrenceRule(raw: string | null): RoutineRecurrenceRule | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string') {
      return parsed as RoutineRecurrenceRule;
    }
    return null;
  } catch {
    return null;
  }
}

/** Compose the reminder text. Never a bare title — say why it is being raised. */
function composeMessage(intent: ScheduledIntent, why: string, event?: DomainEvent): string {
  const head = intent.title?.trim() || 'Follow-up';
  const detail = intent.detail?.trim();
  // A semantic-event commitment is not a clock reminder — saying "(15.10.2026)"
  // would be a lie about why it arrived. Name the event instead.
  const opening = event
    ? `🔔 ${domainEventLabel(event.type)} — ${head}`
    : `⏰ Reminder (${formatDate(intent.fireAt)}) — ${head}`;
  const reason = event
    ? `Triggered by ${domainEventLabel(event.type).toLowerCase()}.`
    : `Still relevant because ${why}.`;
  return [opening, detail || null, reason].filter(Boolean).join('\n');
}

/** `ipc.scheduledIntent.reschedule()` is claim-guarded, same as `claim()` itself — a `false` return means something else already moved this row on. Logged, never swallowed silently, matching "a refused write must not be announced as a success". */
async function rescheduleOrWarn(id: string, nextFireAt: number, resultSummary: string): Promise<void> {
  const ok = await ipc.scheduledIntent.reschedule(id, nextFireAt, resultSummary).catch(() => false);
  if (!ok) {
    appError('[IntentRunner]', 'Routine reschedule did not apply — claim was lost mid-cycle', { id });
  }
}

/**
 * ATLAS_EVOLUTION_PLAN.md Delivery 3, §21 — `action` used to have exactly one
 * live branch (`=== 'notify'`); `escalate_task`/`create_task` were declared in
 * the schema/vocabulary and the Rust doc comment but NEVER creatable (the
 * `schedule_reminder` tool never exposed an `action` parameter at all — the
 * handler hardcoded `'notify'` on every create) and never implemented here —
 * anything that was not `'notify'` silently fell through to the tail-end
 * resolve/reschedule call with no delivery and no effect, reported as a
 * success. Confirmed unused repo-wide before removing them.
 *
 * `run_skill` is the real, third action, run through the ONE canonical Skill
 * executor (`lib/skills/executor.ts`) — never a second execution path. Every
 * OTHER action value — including the two dead ones above, kept working
 * exactly as before would be wrong: a legacy or malformed action must be
 * REJECTED as unsupported, never silently downgraded to a phantom "fired".
 */
interface IntentActionOutcome {
  /** false only when the action itself could not be carried out — never false merely because delivery was suppressed/deduped (that still counts as the commitment having run). */
  ok: boolean;
  /** Short text for the row's `result_summary` column. */
  resultSummary: string;
  /** Present only when something was actually communicated (or attempted) — the caller pushes this to `summary.messages`. Absent for a quiet, correctly-nothing-to-report cycle. */
  deliveredMessage?: string;
}

interface SkillActionPayload {
  skillId: string;
  skillVersion?: number;
  input: unknown;
}

/** `action_payload` is opaque JSON to the backend; a malformed or foreign shape is treated as unsupported, never guessed at. */
function parseSkillActionPayload(raw: string): SkillActionPayload | null {
  try {
    const parsed = JSON.parse(raw || '{}');
    if (parsed && typeof parsed === 'object' && typeof parsed.skillId === 'string' && parsed.skillId) {
      return {
        skillId: parsed.skillId,
        skillVersion: typeof parsed.skillVersion === 'number' ? parsed.skillVersion : undefined,
        input: parsed.input ?? {},
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Turn a successful Skill result into delivery text, and — deterministically,
 * never inferred from prose (§20) — decide whether it is worth telling the
 * user at all. Mirrors §19's example exactly: a deadline review with nothing
 * overdue, or an RFI impact review with nothing material, completes the
 * cycle silently rather than nagging every occurrence.
 */
/**
 * The ONE Skill → human-readable render dispatch. Shared by Routine delivery and
 * the application's deterministic "Atlas Reviews" actions, so adding a Skill's
 * renderer never means editing two sites that can drift.
 */
export function renderSkillResult(result: Extract<SkillExecutionResult<unknown>, { ok: true }>): { hasFindings: boolean; text: string } {
  if (result.skillId === 'deadline_review') {
    const output = result.output as DeadlineReviewOutput;
    if (output.summary.overdueCount === 0) {
      return {
        hasFindings: false,
        text: `Deadline review — nothing overdue (${output.summary.upcomingCount} item(s) due within the window).`,
      };
    }
    return { hasFindings: true, text: renderDeadlineReview(output) };
  }
  if (result.skillId === 'rfi_impact_review') {
    const output = result.output as RfiImpactReviewOutput;
    if (output.materialCount === 0) {
      return {
        hasFindings: false,
        text: `RFI impact review — ${output.findings.length} unresolved RFI(s) reviewed, none material.`,
      };
    }
    return { hasFindings: true, text: renderRfiImpactReview(output) };
  }
  // Unknown Skill id — cannot happen from a payload this module itself wrote,
  // but a foreign/future payload shape must still render something rather
  // than throw.
  return { hasFindings: true, text: JSON.stringify(result.output) };
}

/**
 * The one place a due intent's `action` is dispatched — shared by the
 * one-shot path (`runDueIntents`) and the Routine path (`evaluateRoutineCycle`)
 * so the 3-way branch (`notify` / `run_skill` / unsupported) exists exactly
 * once. Callers own what happens to the ROW (resolve vs. reschedule); this
 * function only decides what happened this cycle.
 */
async function performIntentAction(intent: ScheduledIntent, why: string, now: number, event?: DomainEvent): Promise<IntentActionOutcome> {
  if (intent.action === 'notify') {
    const message = composeMessage(intent, why, event);
    const result = await deliverAtlasMessage({ text: message });
    if (result.status === 'blocked' || result.status === 'duplicate') {
      const reason = result.status === 'blocked' ? result.reason : 'duplicate of a recent alert';
      return { ok: true, resultSummary: `Raised in-app only — ${reason}.`, deliveredMessage: message };
    }
    // A failed Telegram push is swallowed the same way it always was — the
    // intent still resolves/reschedules as fired below.
    return { ok: true, resultSummary: message.split('\n')[0], deliveredMessage: message };
  }

  if (intent.action === 'run_skill') {
    const payload = parseSkillActionPayload(intent.actionPayload);
    if (!payload) {
      appError('[IntentRunner]', 'Routine action_payload is not a valid run_skill payload', { id: intent.id });
      return { ok: false, resultSummary: 'Could not run — the stored Skill request was malformed.' };
    }

    const result = await runSkill(
      payload.skillId,
      payload.input,
      // The cycle's OWN clock, not a fresh `Date.now()` inside the Skill: a
      // Routine's deadline arithmetic must agree with the condition check that
      // triggered it, and be reproducible under a caller-supplied `now` in
      // tests (brief §10's one-clock rule, applied to Skills).
      { projectId: intent.projectId ?? undefined, source: 'routine', commitmentId: intent.id, now },
      { version: payload.skillVersion }
    );

    if (!result.ok) {
      // An internal failure is the CAUSE, and it goes to the app log — the
      // user is not paged about a Skill that could not run this cycle.
      appError('[IntentRunner]', `Skill "${payload.skillId}" failed for a Routine/reminder`, {
        id: intent.id,
        error: result.error,
        detail: result.detail,
      });
      return { ok: false, resultSummary: `Skill "${payload.skillId}" could not run — ${result.detail || result.error}.` };
    }

    const rendered = renderSkillResult(result);
    if (!rendered.hasFindings) {
      return { ok: true, resultSummary: rendered.text }; // nothing worth telling the user — no deliveredMessage
    }

    const delivery = await deliverAtlasMessage({ text: rendered.text });
    if (delivery.status === 'blocked' || delivery.status === 'duplicate') {
      const reason = delivery.status === 'blocked' ? delivery.reason : 'duplicate of a recent alert';
      return { ok: true, resultSummary: `Raised in-app only — ${reason}.`, deliveredMessage: rendered.text };
    }
    return { ok: true, resultSummary: rendered.text.split('\n')[0], deliveredMessage: rendered.text };
  }

  // Anything else — including the never-actually-reachable legacy
  // `escalate_task`/`create_task` — is rejected as unsupported. No silent
  // notify-like downgrade.
  appError('[IntentRunner]', `Unsupported Routine/reminder action "${intent.action}"`, { id: intent.id });
  return { ok: false, resultSummary: `Action "${intent.action}" is not supported — nothing was done.` };
}

/**
 * One evaluation cycle for a `routine` row — the non-terminal counterpart to
 * the `deferred` path in `runDueIntents` below. `holds`/`why` are already
 * computed by the SAME `conditionStillHolds()` every one-shot intent uses —
 * a Routine decides WHEN to evaluate; the condition layer, unchanged,
 * decides WHETHER the result is worth acting on (§15 of the delivery plan).
 */
async function evaluateRoutineCycle(
  intent: ScheduledIntent,
  holds: boolean,
  why: string,
  now: number,
  summary: IntentRunSummary
): Promise<void> {
  // §11: a Routine's project scope is decided once, at creation, and is
  // never re-resolved by name. If it no longer resolves to a real project,
  // the whole commitment is gone — expire it rather than looping forever on
  // a project that will never exist again, and never fall back to a
  // different project.
  if (intent.projectId && !(await projectStillExists(intent.projectId))) {
    await ipc.scheduledIntent.resolve(intent.id, 'expired', 'Expired — its project no longer exists.');
    summary.expired += 1;
    appLog('[IntentRunner]', 'Routine expired — project deleted', { id: intent.id });
    return;
  }

  const rule = parseRecurrenceRule(intent.recurrenceRule);
  if (!rule) {
    // Cannot safely compute a next occurrence — release rather than guess
    // one, so a data problem is retried and diagnosable instead of silently
    // producing an arbitrary future date.
    appError('[IntentRunner]', 'Routine has no valid recurrence rule — releasing without acting', { id: intent.id });
    await ipc.scheduledIntent.release(intent.id).catch(() => {});
    return;
  }

  // Always computed from the cycle's own `now` (the same one `holds`/`why`
  // above were evaluated against), never from the (possibly long-stale)
  // fire_at already on the row — this is what makes a missed occurrence
  // self-heal (§10) rather than requiring a caller to walk forward one at a
  // time, and keeps recurrence + condition evaluation using one consistent
  // clock rather than two independent calls to `Date.now()`.
  const nextFireAt = nextOccurrence(rule, now);

  if (!holds) {
    // §22: nothing worth telling the user this cycle — reschedule silently,
    // no message sent. "Alert me only if something matters" falls out of
    // this for free: the existing binary condition IS the "matters" signal.
    await rescheduleOrWarn(intent.id, nextFireAt, `Not raised — ${why}.`);
    appLog('[IntentRunner]', 'Routine evaluated — nothing to report', { id: intent.id, why });
    return;
  }

  const outcome = await performIntentAction(intent, why, now);
  // A failed action (an unsupported action, or a Skill that could not run)
  // does not kill the Routine — the row is transient trouble, not a reason to
  // stop watching, so it still reschedules for the next normal occurrence
  // rather than being released for an immediate retry (that path stays
  // reserved for a broken recurrence RULE, a data problem this is not).
  await rescheduleOrWarn(intent.id, nextFireAt, outcome.resultSummary);
  if (outcome.ok) {
    summary.fired += 1;
    if (outcome.deliveredMessage) summary.messages.push(outcome.deliveredMessage);
    appLog('[IntentRunner]', 'Routine fired and rescheduled', { id: intent.id, nextFireAt });
  } else {
    summary.failed += 1;
    appError('[IntentRunner]', 'Routine action failed — rescheduled without acting', { id: intent.id, reason: outcome.resultSummary });
  }
}

/** Does the entity an event commitment watches still exist? `null` = cannot tell. */
async function entityStillExists(entityType: string, id: string): Promise<boolean | null> {
  try {
    if (entityType === 'task') {
      const task = await tauriAdapter.invoke<any>('task:get', { id });
      return !!task;
    }
    if (entityType === 'rfi') {
      const rfis = (await tauriAdapter.invoke<any[]>('rfi:list', {})) || [];
      return rfis.some((r) => r.id === id);
    }
    // risk / deliverable expose no `get`; listing every project's rows merely to
    // prove absence is not worth it for v1, so this returns "cannot tell" and
    // the commitment is NEVER expired on uncertainty — the same asymmetry
    // `taskStatus.ts`/`riskStatus.ts` use ("losing a commitment is worse than
    // keeping one that no longer matches").
    return null;
  } catch {
    return null;
  }
}

/**
 * One evaluation for an EVENT-triggered commitment — the semantic-event
 * counterpart to `evaluateRoutineCycle`. It reuses the SAME claim, the same
 * `conditionStillHolds`, the same `performIntentAction`, and the same
 * project-lifecycle rule; there is no second execution owner (brief §18). The
 * one difference is the tail: a scheduled Routine computes a NEXT occurrence,
 * while an event commitment has no schedule, so a firing stamps its outcome and
 * LEAVES IT ARMED (`fire_at` unchanged).
 */
export async function evaluateEventTriggeredCommitment(
  intent: ScheduledIntent,
  now: number,
  summary: IntentRunSummary,
  event?: DomainEvent,
): Promise<void> {
  // Claim first — the same atomic compare-and-swap `runDueIntents` uses, so two
  // dispatches of one event cannot both act (brief §20). Additionally
  // `scheduled_intent_reschedule` only accepts a row in `claimed`.
  const claimed = await ipc.scheduledIntent.claim(intent.id).catch(() => false);
  if (!claimed) {
    appLog('[IntentRunner]', 'Event commitment already claimed — skipped', { id: intent.id });
    return;
  }

  try {
    if (intent.projectId && !(await projectStillExists(intent.projectId))) {
      await ipc.scheduledIntent.resolve(intent.id, 'expired', 'Expired — its project no longer exists.');
      summary.expired += 1;
      appLog('[IntentRunner]', 'Event commitment expired — project deleted', { id: intent.id });
      return;
    }

    // §31: a watch is on a specific ROW. If that row is gone the commitment has
    // nothing to watch — expire it rather than re-targeting by name/reference.
    const entityType = domainEventEntry(intent.eventType)?.entityType;
    const watchedEntityId = parseEventFilter(intent.eventFilter).entityId;
    if (entityType && watchedEntityId) {
      const exists = await entityStillExists(entityType, watchedEntityId);
      if (exists === false) {
        await ipc.scheduledIntent.resolve(intent.id, 'expired', 'Expired — the watched item no longer exists.');
        summary.expired += 1;
        appLog('[IntentRunner]', 'Event commitment expired — watched entity deleted', { id: intent.id });
        return;
      }
    }

    const { holds, why } = await conditionStillHolds(intent, now);
    if (!holds) {
      // Stay ARMED — release back to pending; there is no next occurrence.
      await ipc.scheduledIntent.release(intent.id).catch(() => {});
      appLog('[IntentRunner]', 'Event commitment evaluated — nothing to report', { id: intent.id, why });
      return;
    }

    const outcome = await performIntentAction(intent, why, now, event);
    await rescheduleOrWarn(intent.id, intent.fireAt, outcome.resultSummary);
    if (outcome.ok) {
      summary.fired += 1;
      if (outcome.deliveredMessage) summary.messages.push(outcome.deliveredMessage);
      appLog('[IntentRunner]', 'Event commitment fired (still armed)', { id: intent.id, type: intent.eventType });
    } else {
      summary.failed += 1;
      appError('[IntentRunner]', 'Event commitment action failed — still armed', { id: intent.id, reason: outcome.resultSummary });
    }
  } catch (e) {
    summary.failed += 1;
    appError('[IntentRunner]', 'Event commitment evaluation failed', { id: intent.id, error: String(e) });
    await ipc.scheduledIntent.release(intent.id).catch(() => {});
  }
}

/**
 * Evaluate every intent whose time has come.
 *
 * Called once per autonomous cycle. Safe to call when the agent is idle — it
 * touches only intents that are already due.
 */
const STALE_CLAIM_MS = 5 * 60_000; // a real claim-to-resolve span is ms, not minutes

export async function runDueIntents(now: number = Date.now()): Promise<IntentRunSummary> {
  const summary: IntentRunSummary = { evaluated: 0, fired: 0, expired: 0, failed: 0, messages: [] };

  // Recover any claim a crashed process never released, BEFORE fetching due
  // intents — otherwise a stranded 'claimed' row stays invisible to
  // `due()`'s `WHERE status='pending'` for the life of the app.
  await ipc.scheduledIntent.releaseStaleClaims(STALE_CLAIM_MS).catch(() => 0);

  let due: ScheduledIntent[] = [];
  try {
    due = (await ipc.scheduledIntent.due(now)) || [];
  } catch (e) {
    appError('[IntentRunner]', 'Could not read due intents', { error: String(e) });
    return summary;
  }

  for (const intent of due) {
    summary.evaluated += 1;

    // Stage 2D (N8) — claim before acting. `ipc.scheduledIntent.due()`
    // above and the resolve() calls below used to form a check-then-act
    // race with nothing atomic between them: two evaluation passes (two
    // app processes before the single-instance guard, or two overlapping
    // cycles) could both see this row as `pending`, both deliver the
    // reminder, and both then call `resolve()`, which had no guard of its
    // own. The double DELIVERY would already have happened by the time
    // either `resolve()` ran, so fixing `resolve()` alone cannot close
    // this — the claim has to gate the action itself. `claim()`'s
    // `WHERE status='pending'` UPDATE is the atomic compare-and-swap; only
    // the caller it returns `true` for may proceed.
    const claimed = await ipc.scheduledIntent.claim(intent.id).catch(() => false);
    if (!claimed) {
      appLog('[IntentRunner]', 'Intent already claimed elsewhere this cycle — skipped', { id: intent.id });
      continue;
    }

    try {
      const { holds, why } = await conditionStillHolds(intent, now);

      // A `routine` never reaches a terminal state on a normal cycle — its
      // whole point is to keep checking — so it branches out to its own
      // reschedule-based cycle before any of the `deferred` (one-shot)
      // logic below, which is unchanged.
      if (intent.commitmentKind === 'routine') {
        await evaluateRoutineCycle(intent, holds, why, now, summary);
        continue;
      }

      if (!holds) {
        await ipc.scheduledIntent.resolve(intent.id, 'expired', `Not raised — ${why}.`);
        summary.expired += 1;
        appLog('[IntentRunner]', 'Intent expired', { id: intent.id, why });
        continue;
      }

      // Same quality gate as any other outbound alert applies inside
      // `performIntentAction` for `notify` — a reminder is still a message
      // that reaches the user and must be a complete sentence. Presence-aware
      // delivery (chat / OS toast / Telegram) reuses the same choke point as
      // every other outbound Atlas message — atlasMessenger.ts.
      const outcome = await performIntentAction(intent, why, now);
      // An action that could not be carried out (an unsupported action, or a
      // Skill that failed) resolves as `expired` — the one-shot commitment is
      // done, and this is visibly different from `fired`, never a phantom
      // success (brief §21).
      await ipc.scheduledIntent.resolve(intent.id, outcome.ok ? 'fired' : 'expired', outcome.resultSummary);
      if (outcome.ok) {
        summary.fired += 1;
        if (outcome.deliveredMessage) summary.messages.push(outcome.deliveredMessage);
        appLog('[IntentRunner]', 'Intent fired', { id: intent.id, action: intent.action });
      } else {
        summary.failed += 1;
        appError('[IntentRunner]', 'Intent action failed — resolved as expired', { id: intent.id, action: intent.action, reason: outcome.resultSummary });
      }
    } catch (e) {
      summary.failed += 1;
      appError('[IntentRunner]', 'Intent evaluation failed', { id: intent.id, error: String(e) });
      // Release the claim so a crash/throw between claim() and resolve()
      // does not strand the intent in 'claimed' forever — it goes back to
      // 'pending' and gets a real retry next cycle, the same recovery
      // guarantee Stage 2D's crash/stale-lock principle asks for.
      await ipc.scheduledIntent.release(intent.id).catch(() => {});
    }
  }

  return summary;
}

/**
 * Pending commitments for the planning prompt.
 *
 * Atlas needs to know it has ALREADY promised to chase something, or it will
 * either promise again or act now on a thing it deliberately deferred.
 */
export async function renderPendingIntentsForPrompt(projectId: string): Promise<string> {
  let pending: ScheduledIntent[] = [];
  try {
    pending = (await ipc.scheduledIntent.list(projectId, 'pending')) || [];
  } catch {
    return '';
  }
  if (pending.length === 0) return '';

  const lines = pending
    .slice(0, 6)
    .map((i) => {
      const condition = i.conditionType !== 'always' ? ` (only if ${i.conditionType.replace(/_/g, ' ')})` : '';
      if (i.triggerKind === 'event') {
        return `  • WATCHING "${i.title}" — when ${domainEventLabel(i.eventType).toLowerCase()}${condition}`;
      }
      if (i.commitmentKind === 'routine') {
        const rule = parseRecurrenceRule(i.recurrenceRule);
        const cadence = rule ? describeRecurrence(rule) : 'on a recurring basis';
        return `  • ROUTINE "${i.title}" — ${cadence}, next check ${formatDate(i.fireAt)}${condition}`;
      }
      return `  • "${i.title}" — due ${formatDate(i.fireAt)}${condition}`;
    })
    .join('\n');

  return (
    `\nALREADY SCHEDULED — you committed to these, do not re-raise them now:\n${lines}\n` +
    `If one of these is the issue you were about to act on, it is already handled. Choose something else. ` +
    `A ROUTINE is a standing commitment — do not schedule a second one for the same thing.`
  );
}
