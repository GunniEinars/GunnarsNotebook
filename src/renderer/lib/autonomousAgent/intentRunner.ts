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
import { renderSkillResult as renderSkillOutput } from '../skills';
import type { RfiImpactReviewOutput } from '../skills/rfiImpactReview';
import { domainEventLabel, domainEventEntry, parseEventFilter, type DomainEvent } from './domainEvents';

/** Outcome of one evaluation pass, for logging and tests. */
export interface IntentRunSummary {
  evaluated: number;
  fired: number;
  expired: number;
  failed: number;
  /**
   * Commitment left exactly where it was because the project it belongs to is
   * not being managed right now (Frozen / Closed / archived). Deliberately not
   * folded into `expired` — an expiry is a decision that a commitment is over,
   * and this is the opposite of a decision.
   */
  deferred: number;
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
      // `deliverable_get`, not `deliverable_list {}` — `deliverable_list`
      // REQUIRES projectId (its Rust signature has no "all projects" mode), so
      // the old call threw, was caught into an empty array, and every deferred
      // reminder read as "the deliverable no longer exists" and expired
      // silently: a commitment the user asked for, dropped with no notice.
      const del = await tauriAdapter
        .invoke<any>('deliverable_get', { id: target })
        .catch(() => null);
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

/**
 * `ipc.scheduledIntent.reschedule()` is claim-TOKEN-guarded, like every other
 * transition — a `false` return means the token no longer owns the row (it was
 * released, replaced, or resolved by another runner). Logged, never swallowed
 * silently, matching "a refused write must not be announced as a success".
 *
 * `claimToken` must be the LATEST token for this cycle: the claim token, or the
 * attempt token returned by `markDeliveryStarted` once a delivery began.
 */
async function rescheduleOrWarn(
  id: string,
  nextFireAt: number,
  resultSummary: string,
  claimToken: number,
): Promise<void> {
  const ok = await ipc.scheduledIntent
    .reschedule(id, nextFireAt, resultSummary, claimToken)
    .catch(() => false);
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
  /**
   * false when the action could not be carried out. A delivery suppressed by
   * DE-DUPLICATION still counts as the commitment having run (the gate exists
   * to avoid repeating an equivalent notification), but a message the QUALITY
   * gate refused was never delivered at all and must not be reported as fired.
   */
  ok: boolean;
  /** Short text for the row's `result_summary` column. */
  resultSummary: string;
  /** Present only when something was actually communicated (or attempted) — the caller pushes this to `summary.messages`. Absent for a quiet, correctly-nothing-to-report cycle. */
  deliveredMessage?: string;
  /**
   * The token this outcome leaves the row under. It equals the claim token for
   * an outcome that never began a delivery, and the ATTEMPT token returned by
   * `beginDelivery` once one did — because writing the pre-send marker changes
   * the row's stamp. The caller MUST use this (not the original claim token) for
   * resolve/reschedule.
   */
  claimToken?: number;
}

/** How a suppressed repeat is described — exact means the same text WAS delivered recently; near means only a similar one was. */
function describeDuplicateDelivery(kind: 'exact' | 'near'): string {
  return kind === 'exact'
    ? 'Not repeated — the identical notification was already delivered recently.'
    : 'Not repeated — a near-identical notification was already delivered recently.';
}

/**
 * A quality-gate refusal is not a delivery, so the commitment is resolved
 * truthfully as not-raised AND leaves one actionable Inbox item. Retrying the
 * same text could never pass the same gate, so leaving it `pending` would be an
 * infinite no-delivery loop; the attention row is what makes the outcome
 * visible to the user instead of silently dropping it.
 */
function recordBlockedDelivery(intent: ScheduledIntent, reason: string): void {
  recordAtlasActivity({
    eventType: 'commitment.delivery_blocked',
    projectId: intent.projectId,
    title: `"${intent.title?.trim() || 'A commitment'}" could not be delivered`,
    summary: `Not delivered — ${reason}.`,
    sourceType: 'commitment',
    sourceId: intent.id,
    occurrenceId: String(intent.fireAt),
  });
}

/**
 * Durably record that an external delivery attempt is BEGINNING.
 *
 * This is the pre-send marker, and it is deliberately written BEFORE the
 * message is handed to a channel. `claim()` alone cannot tell a crash before any
 * send (safe to retry) from a crash after the send began (the user may already
 * have received it), and that distinction is the whole B3 policy.
 *
 * If the marker cannot be persisted, NOTHING is sent: sending without it would
 * recreate the blind-retry window, and throwing lets the caller release the
 * claim so a genuinely unattempted delivery can be retried later. A marker
 * write that fails because the claim was lost also throws — this runner must not
 * act on a row another runner owns.
 *
 * Returns the ATTEMPT token. Writing the marker advances the row's claim stamp,
 * so the pre-delivery token is stale from this point on; every later transition
 * (resolve, reschedule) must present the value returned here.
 */
async function markDeliveryStarted(intent: ScheduledIntent, claimToken: number): Promise<number> {
  let deliveryToken: number | null = null;
  try {
    deliveryToken = await ipc.scheduledIntent.beginDelivery(intent.id, claimToken);
  } catch (e) {
    appError('[IntentRunner]', 'Could not record the delivery attempt — nothing was sent', {
      id: intent.id,
      error: String(e),
    });
  }
  if (!deliveryToken) {
    throw new Error('the delivery attempt could not be recorded, so nothing was sent');
  }
  return deliveryToken;
}

/**
 * A delivery attempt that began and was never confirmed. The row is terminal
 * (`delivery_unconfirmed`) and will NOT be re-sent automatically; this Activity
 * item is the visible evidence, alongside the row's own `result_summary`.
 * Never call this for a row whose delivery is known to have failed BEFORE it
 * began — that case is a safe automatic retry.
 */
function recordDeliveryUnconfirmed(intent: ScheduledIntent): void {
  recordAtlasActivity({
    eventType: 'commitment.delivery_unconfirmed',
    projectId: intent.projectId,
    title: `"${intent.title?.trim() || 'A commitment'}" delivery could not be confirmed`,
    summary:
      intent.resultSummary?.trim() ||
      'A delivery attempt began but was not confirmed, so it was not sent again automatically. Retry it if you want it delivered.',
    sourceType: 'commitment',
    sourceId: intent.id,
    occurrenceId: `unconfirmed:${intent.fireAt}`,
  });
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
 * never inferred from prose (§20) — decide whether it is worth telling the user
 * at all. Mirrors §19's example exactly: a deadline review with nothing overdue,
 * or an RFI impact review with nothing material, completes the cycle silently
 * rather than nagging every occurrence.
 *
 * Kept as a thin wrapper over `skills/index.ts`'s derivation so this module's
 * existing callers (Routine delivery and `AtlasReviews`) keep their signature
 * while there is exactly one place a new Skill's renderer has to be added.
 */
export function renderSkillResult(
  result: Extract<SkillExecutionResult<unknown>, { ok: true }>,
  opts: { quietWhenEmpty?: boolean } = {},
): { hasFindings: boolean; text: string } {
  return renderSkillOutput(result.skillId, result.output, opts);
}

/**
 * The one place a due intent's `action` is dispatched — shared by the
 * one-shot path (`runDueIntents`) and the Routine path (`evaluateRoutineCycle`)
 * so the 3-way branch (`notify` / `run_skill` / unsupported) exists exactly
 * once. Callers own what happens to the ROW (resolve vs. reschedule); this
 * function only decides what happened this cycle.
 */
async function performIntentAction(
  intent: ScheduledIntent,
  why: string,
  now: number,
  claimToken: number,
  event?: DomainEvent,
): Promise<IntentActionOutcome> {
  if (intent.action === 'notify') {
    const message = composeMessage(intent, why, event);
    const deliveryToken = await markDeliveryStarted(intent, claimToken);
    const result = await deliverAtlasMessage({ text: message });
    if (result.status === 'blocked') {
      // NOTHING reached the user: `deliverAtlasMessage` refuses before choosing a
      // channel. Reporting this as delivered (which the old branch did) is how a
      // reminder vanished while the log said success.
      const summary = `Not delivered — ${result.reason}.`;
      recordBlockedDelivery(intent, result.reason);
      return { ok: false, resultSummary: summary, claimToken: deliveryToken };
    }
    if (result.status === 'duplicate') {
      // The message was not repeated; say whether the SAME text was delivered
      // before or merely something similar, and never push it as this cycle's
      // delivered message.
      return { ok: true, resultSummary: describeDuplicateDelivery(result.kind), claimToken: deliveryToken };
    }
    if (result.status === 'telegram_failed') {
      // The OUTCOME is fine and stays visible (the Activity row and the intent
      // still resolve/reschedule below) — but an external push that failed is NOT
      // a delivery. `deliveredMessage` is exactly what the caller counts as one,
      // so it is withheld deliberately: reporting a failed push as delivered is
      // how a material finding reaches nobody while the log still says success.
      return {
        ok: true,
        resultSummary: `Produced, but the external push failed — ${message.split('\n')[0]}`,
        claimToken: deliveryToken,
      };
    }
    return {
      ok: true,
      resultSummary: message.split('\n')[0],
      deliveredMessage: message,
      claimToken: deliveryToken,
    };
  }

  if (intent.action === 'run_skill') {
    const payload = parseSkillActionPayload(intent.actionPayload);
    if (!payload) {
      appError('[IntentRunner]', 'Routine action_payload is not a valid run_skill payload', { id: intent.id });
      return {
        ok: false,
        resultSummary: 'Could not run — the stored Skill request was malformed.',
        claimToken,
      };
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
      // …but a delegated responsibility that could not execute IS the user's
      // business, so it reaches Activity. Occurrence identity is the Routine's
      // own `fireAt` — the same logical occurrence the runner is evaluating.
      recordAtlasActivity({
        eventType: 'routine.failed',
        projectId: intent.projectId,
        title: `"${intent.title?.trim() || 'A routine'}" could not complete`,
        summary: `Skill "${payload.skillId}" could not run — ${result.detail || result.error}.`,
        sourceType: 'routine',
        sourceId: intent.id,
        occurrenceId: String(intent.fireAt),
      });
      return {
        ok: false,
        resultSummary: `Skill "${payload.skillId}" could not run — ${result.detail || result.error}.`,
        claimToken,
      };
    }

    // A standing commitment goes quiet when its Skill finds nothing material —
    // `quietWhenEmpty` is that behaviour, and it is deliberately NOT what an
    // explicitly-requested review gets (see `skills/index.ts`).
    const rendered = renderSkillResult(result, { quietWhenEmpty: true });
    if (!rendered.hasFindings) {
      // nothing worth telling the user — no deliveredMessage, and no delivery
      // began, so the row is still under the claim token.
      return { ok: true, resultSummary: rendered.text, claimToken };
    }

    // A meaningful finding from a standing commitment is a durable outcome, not
    // just this cycle's message: one Activity row for the Routine (the PARENT
    // execution owns the user-facing record — never one row per Skill step).
    recordAtlasActivity({
      eventType: 'routine.result_material',
      projectId: intent.projectId,
      title: `"${intent.title?.trim() || 'A routine'}" found something`,
      summary: rendered.text.split('\n')[0],
      sourceType: 'routine',
      sourceId: intent.id,
      occurrenceId: String(intent.fireAt),
    });

    const deliveryToken = await markDeliveryStarted(intent, claimToken);
    const delivery = await deliverAtlasMessage({ text: rendered.text });
    if (delivery.status === 'blocked') {
      // Same rule as the notify branch: a quality-gate refusal delivered
      // nothing, so the outcome must not be counted as a fired occurrence.
      const summary = `Not delivered — ${delivery.reason}.`;
      recordBlockedDelivery(intent, delivery.reason);
      return { ok: false, resultSummary: summary, claimToken: deliveryToken };
    }
    if (delivery.status === 'duplicate') {
      return { ok: true, resultSummary: describeDuplicateDelivery(delivery.kind), claimToken: deliveryToken };
    }
    if (delivery.status === 'telegram_failed') {
      // The finding was produced, but the only channel that could reach the user
      // failed. Withhold `deliveredMessage` for the same reason as `notify`.
      return {
        ok: true,
        resultSummary: `Produced, but the external push failed — ${rendered.text.split('\n')[0]}`,
        claimToken: deliveryToken,
      };
    }
    return {
      ok: true,
      resultSummary: rendered.text.split('\n')[0],
      deliveredMessage: rendered.text,
      claimToken: deliveryToken,
    };
  }

  // Anything else — including the never-actually-reachable legacy
  // `escalate_task`/`create_task` — is rejected as unsupported. No silent
  // notify-like downgrade.
  appError('[IntentRunner]', `Unsupported Routine/reminder action "${intent.action}"`, { id: intent.id });
  return {
    ok: false,
    resultSummary: `Action "${intent.action}" is not supported — nothing was done.`,
    claimToken,
  };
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
  summary: IntentRunSummary,
  claimToken: number,
): Promise<void> {
  // §11: a Routine's project scope is decided once, at creation, and is
  // never re-resolved by name. If it no longer resolves to a real project,
  // the whole commitment is gone — expire it rather than looping forever on
  // a project that will never exist again, and never fall back to a
  // different project.
  if (intent.projectId && !(await projectStillExists(intent.projectId))) {
    await ipc.scheduledIntent.resolve(
      intent.id,
      'expired',
      'Expired — its project no longer exists.',
      claimToken,
    );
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
    await ipc.scheduledIntent.release(intent.id, claimToken).catch(() => {});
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
    await rescheduleOrWarn(intent.id, nextFireAt, `Not raised — ${why}.`, claimToken);
    appLog('[IntentRunner]', 'Routine evaluated — nothing to report', { id: intent.id, why });
    return;
  }

  const outcome = await performIntentAction(intent, why, now, claimToken);
  // A failed action (an unsupported action, or a Skill that could not run)
  // does not kill the Routine — the row is transient trouble, not a reason to
  // stop watching, so it still reschedules for the next normal occurrence
  // rather than being released for an immediate retry (that path stays
  // reserved for a broken recurrence RULE, a data problem this is not).
  //
  // The reschedule uses the token the OUTCOME leaves behind: once a delivery
  // began, that is the attempt token, not the original claim token.
  await rescheduleOrWarn(intent.id, nextFireAt, outcome.resultSummary, outcome.claimToken ?? claimToken);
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
  // dispatches of one event cannot both act (brief §20). Every write below
  // presents this claim token, so a claim that was released and replaced can
  // never be written by this runner.
  const claimToken = await ipc.scheduledIntent.claim(intent.id).catch(() => null);
  if (!claimToken) {
    appLog('[IntentRunner]', 'Event commitment already claimed — skipped', { id: intent.id });
    return;
  }

  try {
    if (intent.projectId && !(await projectStillExists(intent.projectId))) {
      await ipc.scheduledIntent.resolve(
        intent.id,
        'expired',
        'Expired — its project no longer exists.',
        claimToken,
      );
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
        await ipc.scheduledIntent.resolve(
          intent.id,
          'expired',
          'Expired — the watched item no longer exists.',
          claimToken,
        );
        summary.expired += 1;
        appLog('[IntentRunner]', 'Event commitment expired — watched entity deleted', { id: intent.id });
        return;
      }
    }

    const { holds, why } = await conditionStillHolds(intent, now);
    if (!holds) {
      // Stay ARMED — release back to pending; there is no next occurrence.
      await ipc.scheduledIntent.release(intent.id, claimToken).catch(() => {});
      appLog('[IntentRunner]', 'Event commitment evaluated — nothing to report', { id: intent.id, why });
      return;
    }

    const outcome = await performIntentAction(intent, why, now, claimToken, event);
    await rescheduleOrWarn(
      intent.id,
      intent.fireAt,
      outcome.resultSummary,
      outcome.claimToken ?? claimToken,
    );
    if (outcome.ok) {
      summary.fired += 1;
      if (outcome.deliveredMessage) summary.messages.push(outcome.deliveredMessage);
      // Closure pass (Foundation v1) — the durable trace for a WATCH occurrence.
      // Written from the OUTCOME, before and independently of delivery, so a
      // fire whose external push fails is still visible when the user returns.
      // Occurrence identity is the event id, so a duplicate delivery of the same
      // event collapses onto one row (the dispatcher's own guard is the first
      // line of defence; this is the structural one).
      recordAtlasActivity({
        eventType: 'watch.triggered',
        projectId: intent.projectId,
        title: `${intent.title?.trim() || 'A watch'} triggered`,
        summary: outcome.resultSummary,
        sourceType: 'watch',
        sourceId: intent.id,
        entityType: event?.entityType ?? '',
        entityId: event?.entityId ?? intent.missionTargetId,
        occurrenceId: event?.eventId ?? String(intent.fireAt),
        correlationId: event?.eventId,
      });
      appLog('[IntentRunner]', 'Event commitment fired (still armed)', { id: intent.id, type: intent.eventType });
    } else {
      summary.failed += 1;
      appError('[IntentRunner]', 'Event commitment action failed — still armed', { id: intent.id, reason: outcome.resultSummary });
    }
  } catch (e) {
    summary.failed += 1;
    appError('[IntentRunner]', 'Event commitment evaluation failed', { id: intent.id, error: String(e) });
    // Only a still-claimed row is releasable; after a delivery began this is a
    // deliberate no-op and B3's stale-delivery recovery settles the row.
    await ipc.scheduledIntent.release(intent.id, claimToken).catch(() => {});
  }
}

import {
  isMission,
  isTerminalMissionStatus,
  missionEntry,
  missionLabel,
  missionTargetLabel,
  type MissionStatus,
} from './missions';
import { recordAtlasActivity, resolveActivityForSource } from '../atlasActivity';
import { proposeMissionAction, expireProposalsForCommitment } from '../actionProposals';
import { describeImpactDetail, describeMissionAttention } from './missionAttentionText';
import { isManageableProject, lifecycleOf } from '../projectLifecycle';

/** How often a Mission re-checks itself when no semantic event arrives. */
const MISSION_FALLBACK_MS = 24 * 60 * 60 * 1000;
/** Enter `needs_attention` this far before an optional deadline. */
const MISSION_DEADLINE_WARN_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * The analytical substep of a Mission, isolated on purpose: a Mission's
 * RESPONSIBILITY must survive this failing. Under an explicit local-only setup
 * the bounded Skill may be slow or unreliable (Delivery 3/4), and that is a
 * reason to skip the analysis truthfully — never a reason to drop the
 * deterministic monitoring the user actually asked for.
 */
async function reviewMissionImpact(
  skillId: string,
  lookaheadDays: number,
  projectId: string,
  rfiId: string,
  now: number,
): Promise<
  { ok: true; impact: string; finding: { affectedTaskIds: string[] } } | { ok: false; reason: string }
> {
  if (!projectId) return { ok: false, reason: 'no project scope recorded' };
  const result = await runSkill(
    skillId,
    { lookaheadDays },
    { projectId, source: 'routine', now },
  );
  if (!result.ok) {
    return { ok: false, reason: `${result.error}${result.detail ? `: ${result.detail}` : ''}` };
  }
  const output = result.output as RfiImpactReviewOutput | undefined;
  const finding = output?.findings?.find((f) => f.rfiId === rfiId);
  if (!finding) return { ok: false, reason: 'the review did not cover the watched RFI' };
  return { ok: true, impact: finding.impact, finding: { affectedTaskIds: finding.affectedTaskIds ?? [] } };
}

/**
 * The ONE Mission evaluator (Delivery 6 §45). Every activation path — a semantic
 * event, the periodic fallback sweep, or startup recovery through that same
 * sweep — calls this. There is no second completion rule anywhere, and the
 * Mission never asks a model whether it is done: the register's own status is
 * the fact.
 *
 * `mission_status` is the OUTCOME. The row `status` is its derived LIFECYCLE: a
 * live Mission is re-armed to `pending`, a completed one becomes `fired` and a
 * blocked one `expired`. Both axes are written by ONE guarded statement inside
 * `scheduled_intent_update_mission` — never by two calls — so a runner that lost
 * its claim cannot overwrite a newer result, and a terminal outcome can never be
 * stored beside a non-terminal lifecycle.
 */
/**
 * Fetch the canonical rows a Mission type watches — ONE lookup, driven by the
 * registry, scoped to the Mission's own project.
 *
 * `projectId` is not optional decoration: `deliverable_list` REQUIRES it, and an
 * earlier version passed nothing, which made `invoke` throw, which this helper
 * swallowed, which made every Deliverable Mission believe its target had been
 * deleted and block immediately. The native Part 21 caught it. Scoping is also
 * strictly better for RFIs: a Mission can only ever mean its own project's rows.
 */
async function fetchMissionTargets(targetType: string, projectId?: string | null): Promise<any[]> {
  try {
    if (targetType === 'rfi') return (await tauriAdapter.invoke<any[]>('rfi:list', { projectId })) || [];
    if (targetType === 'deliverable') {
      if (!projectId) return [];
      return (await tauriAdapter.invoke<any[]>('deliverable_list', { projectId })) || [];
    }
    return [];
  } catch {
    return [];
  }
}

export async function evaluateMission(
  intent: ScheduledIntent,
  now: number,
  summary: IntentRunSummary,
  event?: DomainEvent,
): Promise<void> {
  // Terminal Missions are never evaluated again. The matcher and the sweep both
  // filter them out too — this is the authoritative guard, not a duplicate.
  if (isTerminalMissionStatus(intent.missionStatus)) return;

  // Only a LIVE commitment is evaluated. Both activation paths already filter to
  // `pending`, but the evaluator is the authoritative guard: a paused, cancelled
  // or expired Mission must never raise an Activity item — or (Delivery 9) an
  // action proposal that the user could then approve for a Mission they stopped.
  if (intent.status !== 'pending') return;

  // Same atomic claim as every other activation path, so an event and the
  // fallback sweep landing together cannot both apply an evaluation. The claim
  // TOKEN is what every write below presents, so a claim this runner lost (and
  // another runner replaced) can never be written by this one.
  const claimToken = await ipc.scheduledIntent.claim(intent.id).catch(() => null);
  if (!claimToken) {
    appLog('[Mission]', 'Mission already claimed — skipped', { id: intent.id });
    return;
  }

  const stamp = async (
    status: MissionStatus,
    lastStatus: string,
    lastImpact: string,
    resultSummary: string,
  ): Promise<boolean> => {
    const ok = await ipc.scheduledIntent
      .updateMission(
        intent.id,
        status,
        lastStatus,
        lastImpact,
        now + MISSION_FALLBACK_MS,
        resultSummary,
        claimToken,
      )
      .catch(() => false);
    if (!ok) appError('[Mission]', 'Mission outcome did not apply — claim was lost mid-cycle', { id: intent.id });
    return ok;
  };

  /**
   * Terminal end. ONE guarded statement writes the Mission OUTCOME and the row
   * LIFECYCLE together (`completed → fired`, `blocked → expired`). The previous
   * shape stamped the outcome, then called the generic `resolve()` as a second
   * unguarded write — so a runner that had lost its claim could overwrite a
   * newer result, and a failed second write left `pending` + terminal outcome.
   * If the write is refused, this THROWS rather than letting the caller record
   * a completion, a notification or an Activity row for something that did not
   * persist.
   */
  const end = async (
    status: MissionStatus,
    lastStatus: string,
    lastImpact: string,
    text: string,
  ): Promise<void> => {
    const ok = await stamp(status, lastStatus, lastImpact, text);
    if (!ok) {
      throw new Error('the Mission outcome could not be recorded — its claim was lost');
    }
  };

  try {
    const entry = missionEntry(intent.missionKind);
    if (!entry) {
      await ipc.scheduledIntent.release(intent.id, claimToken).catch(() => {});
      appError('[Mission]', 'Unknown Mission kind — not evaluated', { id: intent.id, kind: intent.missionKind });
      return;
    }

    // Project lifecycle — identical contract to a scheduled Routine. No
    // reattachment, and no notification (there is no one to tell).
    //
    // A Mission is READ-ONLY monitoring until it escalates, and escalating means
    // raising a proposal. So a Mission on a Frozen or Closed project does not
    // "end" — ending it would be a permanent decision about a temporary state,
    // and reactivating the project would find its Missions destroyed. It is
    // DEFERRED: released back to pending and re-evaluated next cycle, which
    // costs nothing and resumes automatically when the project is reactivated.
    if (intent.projectId && !(await projectStillExists(intent.projectId))) {
      await end('blocked', intent.missionLastStatus, intent.missionLastImpact, 'Ended — its project no longer exists.');
      summary.expired += 1;
      return;
    }
    if (intent.projectId) {
      const lifecycleRow = await tauriAdapter
        .invoke<any>('project:get', { id: intent.projectId })
        .catch(() => null);
      if (lifecycleRow && !isManageableProject(lifecycleRow)) {
        await ipc.scheduledIntent.release(intent.id, claimToken).catch(() => {});
        const state = lifecycleOf(lifecycleRow);
        appLog(
          '[Mission]',
          `Deferred — "${lifecycleRow.name ?? intent.projectId}" is ${state}; Atlas does not manage it`
        );
        summary.deferred += 1;
        return;
      }
    }

    // Target existence, resolved from the TYPE's own entity type — one lookup for
    // every Mission type, no per-type branch. The Mission was created against a
    // canonical id, so a missing row means the thing is GONE, never a cue to find
    // a lookalike.
    const heading = intent.title?.trim() || missionLabel(intent.missionKind);
    const targetRows = await fetchMissionTargets(entry.targetType, intent.projectId);
    const targetRow = targetRows.find((r) => r.id === intent.missionTargetId);
    const entityType = entry.targetType;
    if (!targetRow) {
      const text = `The ${entityType} this Mission was monitoring no longer exists.`;
      await end('blocked', intent.missionLastStatus, intent.missionLastImpact, text);
      summary.failed += 1;
      recordAtlasActivity({
        eventType: 'mission.blocked',
        projectId: intent.projectId,
        title: `${heading} — blocked. ${text}`,
        sourceType: 'mission',
        sourceId: intent.id,
        entityType,
        entityId: intent.missionTargetId,
        occurrenceId: 'blocked:target_missing',
      });
      void resolveActivityForSource(intent.id, 'mission.needs_attention');
      // Delivery 9 §12/§36: the Mission stopped needing attention, so any
      // still-actionable proposal for it is stale. State-based expiry, never a
      // timer — and the user must never be able to approve a follow-up task for
      // a Mission that already reached its outcome.
      void expireProposalsForCommitment(intent.id);
      await deliverAtlasMessage({ text: `⚠️ ${heading} — ${text}` });
      return;
    }

    // 1. DOMAIN observation. THIS is the only type-specific code: the type reads
    //    its own canonical row and reports truth. The engine below owns every
    //    transition, so a third Mission type cannot become a second engine.
    const evaluation = entry.evaluateTarget(targetRow, intent, now);
    const observed = evaluation.observedStatus;
    const targetLabel = missionTargetLabel(targetRow, entityType);

    if (evaluation.outcome === 'completed') {
      const text = `${targetLabel} ${evaluation.reason ?? `reached ${observed}`}. Mission completed.`;
      await end('completed', observed, intent.missionLastImpact, text);
      summary.fired += 1;
      recordAtlasActivity({
        eventType: 'mission.completed',
        projectId: intent.projectId,
        title: `${heading} — completed`,
        summary: text,
        sourceType: 'mission',
        sourceId: intent.id,
        entityType,
        entityId: intent.missionTargetId,
        occurrenceId: `completed:${observed}`,
      });
      // The responsibility is discharged, so any attention it raised is no
      // longer the user's problem. The historical row stays visible.
      void resolveActivityForSource(intent.id, 'mission.needs_attention');
      // Delivery 9 §12/§36: the Mission stopped needing attention, so any
      // still-actionable proposal for it is stale. State-based expiry, never a
      // timer — and the user must never be able to approve a follow-up task for
      // a Mission that already reached its outcome.
      void expireProposalsForCommitment(intent.id);
      const delivery = await deliverAtlasMessage({ text: `✅ ${heading} — ${text}` });
      // Only a CONFIRMED send counts as delivered. A failed Telegram push leaves
      // the Activity row and the in-app message in place, but must not be
      // reported as delivery.
      if (delivery.status === 'sent') summary.messages.push(text);
      else appLog('[Mission]', 'Completion notice not confirmed as delivered', { id: intent.id, status: delivery.status });
      return;
    }
    if (evaluation.outcome === 'blocked') {
      const text = `${targetLabel} ${evaluation.reason ?? `is ${observed}`}.`;
      await end('blocked', observed, intent.missionLastImpact, text);
      summary.failed += 1;
      recordAtlasActivity({
        eventType: 'mission.blocked',
        projectId: intent.projectId,
        title: `${heading} — blocked`,
        summary: text,
        sourceType: 'mission',
        sourceId: intent.id,
        entityType,
        entityId: intent.missionTargetId,
        occurrenceId: `blocked:${observed}`,
      });
      void resolveActivityForSource(intent.id, 'mission.needs_attention');
      // Delivery 9 §12/§36: the Mission stopped needing attention, so any
      // still-actionable proposal for it is stale. State-based expiry, never a
      // timer — and the user must never be able to approve a follow-up task for
      // a Mission that already reached its outcome.
      void expireProposalsForCommitment(intent.id);
      await deliverAtlasMessage({ text: `⚠️ ${heading} — ${text}` });
      return;
    }

    // 2. Optional analytical substep, DECLARED by the type and RUN by the engine.
    //    A failure here never fails the Mission. The finding is kept, not just
    //    its impact class, so the escalation sentence can name the REAL affected
    //    work instead of saying "material" and stopping.
    let impact = intent.missionLastImpact;
    let impactFinding: { affectedTaskIds: string[] } | null = null;
    if (intent.missionMonitorImpact && entry.impactReview) {
      const reviewed = await reviewMissionImpact(
        entry.impactReview.skillId,
        entry.impactReview.lookaheadDays,
        intent.projectId ?? '',
        intent.missionTargetId,
        now,
      );
      if (reviewed.ok) {
        impact = reviewed.impact;
        impactFinding = reviewed.finding;
      } else {
        appLog('[Mission]', 'Impact analysis unavailable — deterministic monitoring continues', {
          id: intent.id,
          reason: reviewed.reason,
        });
      }
    }

    // 3. Meaningful transitions only (§38/§39) — decided from STRUCTURED
    //    previous state, never from a fingerprint of generated message text.
    //    Deadline: explicit on the Mission, else the TYPE's derived value (a
    //    deliverable's own planned due date), else none.
    const deadline =
      typeof intent.missionDeadlineAt === 'number'
        ? intent.missionDeadlineAt
        : evaluation.derivedDeadlineAt ?? null;
    const deadlineSoon = deadline !== null && deadline - now <= MISSION_DEADLINE_WARN_MS;
    const deadlinePassed = deadline !== null && deadline < now;
    const impactEscalated = impact === 'material' && intent.missionLastImpact !== 'material';
    const warn = impactEscalated || (deadlineSoon && intent.missionStatus !== 'needs_attention');
    // Clearing requires the REASON to be gone: a Mission whose finding is still
    // `material` must not drift back to `active` merely because this evaluation
    // did not RE-escalate (the escalation already happened last cycle).
    const clear = impact !== 'material' && !deadlineSoon && intent.missionStatus === 'needs_attention';
    const nextStatus: MissionStatus = warn ? 'needs_attention' : clear ? 'active' : ((intent.missionStatus as MissionStatus) || 'active');

    // Everything above is computation only. The durable transition is written
    // FIRST, and every externally visible effect below happens only once that
    // transition is confirmed — the same contract terminal `end()` enforces. A
    // refused write means this runner lost its claim, so a success-visible
    // Activity row, notification, proposal or `fired` count must never exist for
    // an outcome the row did not record.
    let resultSummary = `Monitoring ${targetLabel} (${observed}).`;
    let attentionReason: string | null = null;
    if (warn) {
      // One sentence covering every reason for the escalation. The impact clause
      // is built ONLY from the validated finding's own task ids, resolved against
      // this project's real rows — a model never names a task, and an id the
      // schema did not admit can never reach the sentence.
      let impactDetail: string | null = null;
      if (impact === 'material') {
        const affectedIds = new Set(impactFinding?.affectedTaskIds ?? []);
        const tasks =
          affectedIds.size > 0 && intent.projectId
            ? (await ipc.task.list(intent.projectId).catch(() => [])) || []
            : [];
        impactDetail = describeImpactDetail({
          tasks: tasks
            .filter((t) => affectedIds.has(t.id))
            .map((t) => ({ title: t.title, dueDate: t.dueDate })),
        });
      }
      attentionReason = describeMissionAttention({
        targetType: entityType,
        targetLabel,
        target: targetRow,
        deadline,
        deadlinePassed,
        now,
        impactDetail,
      });
      resultSummary = `Needs attention — ${attentionReason}.`;
    } else if (clear) {
      resultSummary = `Back to monitoring — ${targetLabel} is no longer flagged.`;
    }

    const persisted = await stamp(nextStatus, observed, impact, resultSummary);
    if (!persisted) {
      throw new Error('the Mission outcome could not be recorded — its claim was lost');
    }

    if (warn && attentionReason !== null) {
      // ONE Activity row per escalation occurrence. The occurrence id is the
      // TRANSITION plus what was observed, so a reevaluation that stays in
      // `needs_attention` records nothing further, while a genuinely new
      // escalation after the target moved on is not silently swallowed.
      recordAtlasActivity({
        eventType: 'mission.needs_attention',
        projectId: intent.projectId,
        title: `${heading} — needs your attention`,
        summary: attentionReason,
        sourceType: 'mission',
        sourceId: intent.id,
        entityType,
        entityId: intent.missionTargetId,
        occurrenceId: `${intent.missionStatus || 'active'}->needs_attention:${impact || observed}`,
        correlationId: event?.eventId,
      });
      await deliverAtlasMessage({ text: `⚠️ ${heading} — ${attentionReason}.` });
      summary.fired += 1;

      // Delivery 9 — the escalation may raise ONE bounded action proposal. The
      // type DECLARES the capability; the shared policy turns it into a canonical
      // tool call with deterministic arguments, and nothing executes until the
      // user approves that exact frozen action.
      if (entry.suggestedActions.includes('create_follow_up_task')) {
        proposeMissionAction({
          mission: intent,
          targetType: entityType,
          targetId: intent.missionTargetId,
          targetLabel,
          reason: attentionReason,
          occurrence: `${intent.missionStatus || 'active'}->needs_attention:${impact || observed}`,
          deadlineAt: deadline,
          now,
        });
      }
    } else if (clear) {
      // The reason cleared, so any proposal raised for it is no longer warranted.
      // New facts require a NEW proposal, never a mutated approved one (§13).
      void expireProposalsForCommitment(intent.id);
      // Silent: the reason cleared, so the Inbox item is resolved automatically
      // rather than the user being told "everything is fine now".
      void resolveActivityForSource(intent.id, 'mission.needs_attention');
      // Delivery 9 §12/§36: the Mission stopped needing attention, so any
      // still-actionable proposal for it is stale. State-based expiry, never a
      // timer — and the user must never be able to approve a follow-up task for
      // a Mission that already reached its outcome.
      void expireProposalsForCommitment(intent.id);
    }

    appLog('[Mission]', 'Mission evaluated', {
      id: intent.id,
      event: event?.type,
      status: nextStatus,
      targetStatus: observed,
      impact,
    });
  } catch (e) {
    summary.failed += 1;
    appError('[Mission]', 'Mission evaluation failed', { id: intent.id, error: String(e) });
    // Only a still-claimed row is releasable; `delivering` is settled by B3's
    // recovery, never released into a retry.
    await ipc.scheduledIntent.release(intent.id, claimToken).catch(() => {});
  }
}

/**
 * The periodic fallback sweep — the reason a Mission does not depend on
 * receiving every ephemeral semantic event (§42). Called from the autonomous
 * tick, so it also serves STARTUP RECOVERY: a Mission whose RFI changed while
 * the app was closed is evaluated from the canonical database state, not from
 * replayed events.
 */
export async function runDueMissions(now: number = Date.now()): Promise<IntentRunSummary> {
  const summary: IntentRunSummary = { evaluated: 0, fired: 0, expired: 0, failed: 0, deferred: 0, messages: [] };

  await ipc.scheduledIntent.releaseStaleClaims(STALE_CLAIM_MS).catch(() => 0);

  let pending: ScheduledIntent[] = [];
  try {
    pending = (await ipc.scheduledIntent.list(undefined, 'pending')) || [];
  } catch (e) {
    appError('[Mission]', 'Could not read Missions for the fallback sweep', { error: String(e) });
    return summary;
  }

  const due = pending.filter(
    (i) => isMission(i) && !isTerminalMissionStatus(i.missionStatus) && i.fireAt <= now,
  );
  for (const mission of due) {
    summary.evaluated += 1;
    await evaluateMission(mission, now, summary);
  }
  return summary;
}

/**
 * Evaluate every intent whose time has come.
 *
 * Called once per autonomous cycle. Safe to call when the agent is idle — it
 * touches only intents that are already due.
 */
const STALE_CLAIM_MS = 5 * 60_000; // a real claim-to-resolve span is ms, not minutes

export async function runDueIntents(now: number = Date.now()): Promise<IntentRunSummary> {
  const summary: IntentRunSummary = { evaluated: 0, fired: 0, expired: 0, failed: 0, deferred: 0, messages: [] };

  // B3 — recover delivery attempts a crashed process never confirmed. This MUST
  // run before `due()`: a stale `delivering` row is not due, and it must never
  // become due again. It is marked `delivery_unconfirmed` (terminal, explicit
  // retry only) and left visible in Activity. A stale `claimed` row is a
  // different case — nothing was sent, so `release_stale_claims` below may
  // safely put it back to `pending`.
  try {
    const unconfirmed = (await ipc.scheduledIntent.recoverStaleDeliveries(STALE_CLAIM_MS)) || [];
    for (const intent of unconfirmed) {
      recordDeliveryUnconfirmed(intent);
      appError('[IntentRunner]', 'Delivery attempt not confirmed — not re-sent automatically', {
        id: intent.id,
        title: intent.title,
      });
    }
  } catch (e) {
    appError('[IntentRunner]', 'Could not recover unconfirmed deliveries', { error: String(e) });
  }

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
    // the caller it returns a TOKEN for may proceed, and every write below
    // presents that token (or the attempt token a delivery produces), so a
    // claim this runner lost can never be written by it.
    const claimToken = await ipc.scheduledIntent.claim(intent.id).catch(() => null);
    if (!claimToken) {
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
        await evaluateRoutineCycle(intent, holds, why, now, summary, claimToken);
        continue;
      }

      if (!holds) {
        await ipc.scheduledIntent.resolve(
          intent.id,
          'expired',
          `Not raised — ${why}.`,
          claimToken,
        );
        summary.expired += 1;
        appLog('[IntentRunner]', 'Intent expired', { id: intent.id, why });
        continue;
      }

      // Same quality gate as any other outbound alert applies inside
      // `performIntentAction` for `notify` — a reminder is still a message
      // that reaches the user and must be a complete sentence. Presence-aware
      // delivery (chat / OS toast / Telegram) reuses the same choke point as
      // every other outbound Atlas message — atlasMessenger.ts.
      const outcome = await performIntentAction(intent, why, now, claimToken);
      // An action that could not be carried out (an unsupported action, or a
      // Skill that failed) resolves as `expired` — the one-shot commitment is
      // done, and this is visibly different from `fired`, never a phantom
      // success (brief §21). The token is the one the outcome left behind: a
      // begun delivery moves the row's stamp, so the claim token is stale.
      await ipc.scheduledIntent.resolve(
        intent.id,
        outcome.ok ? 'fired' : 'expired',
        outcome.resultSummary,
        outcome.claimToken ?? claimToken,
      );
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
      // guarantee Stage 2D's crash/stale-lock principle asks for. A row whose
      // delivery began is `delivering` and is NOT releasable: B3's recovery
      // settles it as `delivery_unconfirmed`, never as a blind retry.
      await ipc.scheduledIntent.release(intent.id, claimToken).catch(() => {});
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
