/**
 * Trigger matching and dispatch — ATLAS_EVOLUTION_PLAN.md Delivery 5.
 *
 * One canonical matcher, one dispatch path. An emitter never decides which
 * Routine fires; `emitDataChanged` → `emitDomainEventForMutation` publishes, and
 * this module is the ONE consumer that matches and evaluates (brief §17).
 *
 * The evaluation itself is NOT reimplemented here: a matched commitment is handed
 * to `evaluateEventTriggeredCommitment`, which reuses the scheduled Routine's
 * claim, condition layer, action dispatcher and policy. There is one evaluation
 * owner (brief §18).
 */

import { ipc } from '../ipc';
import { appLog, appError } from '../../store/useLogStore';
import type { ScheduledIntent } from '../bindings';
import { subscribeToDomainEvents, parseEventFilter, type DomainEvent } from './domainEvents';
import { evaluateEventTriggeredCommitment, evaluateMission, type IntentRunSummary } from './intentRunner';
import { missionEntry, isTerminalMissionStatus } from './missions';

/**
 * Does this commitment watch this event? All of: event-triggered, still active,
 * same event type, same canonical project, and a filter that matches. Paused /
 * claimed / fired / cancelled / expired rows are not `pending`, so the status
 * check covers every lifecycle state without a second vocabulary (brief §29).
 *
 * A MISSION matches on its registry's activation set rather than one stored type
 * (a status change emits `rfi.status_changed`, not `rfi.updated`), and only for
 * its own canonical target id — a Mission can never be woken by a lookalike.
 */
export function matchesDomainEvent(intent: ScheduledIntent, event: DomainEvent): boolean {
  if (intent.status !== 'pending') return false;

  if (intent.commitmentKind === 'mission') {
    // A terminal Mission is never reevaluated (§37).
    if (isTerminalMissionStatus(intent.missionStatus)) return false;
    const entry = missionEntry(intent.missionKind);
    if (!entry) return false;
    if (!entry.activationEvents.includes(event.type)) return false;
    if (!intent.projectId || intent.projectId !== event.projectId) return false;
    if (event.entityType !== entry.targetType) return false;
    return event.entityId === intent.missionTargetId;
  }

  if (intent.triggerKind !== 'event') return false;
  if (!intent.eventType || intent.eventType !== event.type) return false;
  // Canonical project identity, application-owned on both sides. A blank
  // projectId is never a wildcard — an unscoped commitment matches nothing.
  if (!intent.projectId || intent.projectId !== event.projectId) return false;
  const filter = parseEventFilter(intent.eventFilter);
  if (filter.entityId && filter.entityId !== event.entityId) return false;
  if (filter.entityType && filter.entityType !== event.entityType) return false;
  return true;
}

/**
 * Idempotency: one `(commitmentId, eventId)` pair acts at most once per session.
 * In-memory is deliberate — semantic events are ephemeral (brief §22 Option A),
 * and a restart simply re-arms; the scheduled cycle remains the safety net.
 */
const handledPairs = new Set<string>();
const HANDLED_CAP = 2000;

function pairKey(commitmentId: string, eventId: string): string {
  return `${commitmentId}|${eventId}`;
}

export function wasHandledForTests(commitmentId: string, eventId: string): boolean {
  return handledPairs.has(pairKey(commitmentId, eventId));
}

export function resetHandledEventsForTests(): void {
  handledPairs.clear();
}

function markHandled(commitmentId: string, eventId: string): void {
  if (handledPairs.size >= HANDLED_CAP) {
    for (const k of [...handledPairs].slice(0, HANDLED_CAP / 2)) handledPairs.delete(k);
  }
  handledPairs.add(pairKey(commitmentId, eventId));
}

export interface EventDispatchSummary {
  matched: number;
  fired: number;
  failed: number;
  expired: number;
  /** Matched but deliberately not acted on (self-trigger, or already handled). */
  skipped: number;
}

/**
 * Deliver one semantic event to every commitment that watches it.
 *
 * Never throws: an event consumer must not be able to break the write that
 * produced the event.
 */
export async function handleDomainEvent(event: DomainEvent, now: number = Date.now()): Promise<EventDispatchSummary> {
  const summary: EventDispatchSummary = { matched: 0, fired: 0, failed: 0, expired: 0, skipped: 0 };

  let pending: ScheduledIntent[] = [];
  try {
    pending = (await ipc.scheduledIntent.list(undefined, 'pending')) || [];
  } catch (e) {
    appError('[EventTriggers]', 'Could not read commitments for a domain event', { error: String(e), type: event.type });
    return summary;
  }

  const matches = pending.filter((i) => matchesDomainEvent(i, event));
  summary.matched = matches.length;
  if (matches.length === 0) return summary;

  for (const intent of matches) {
    // Loop guard (brief §39): a commitment's OWN action must not re-trigger it.
    // Correlation is set by the action that caused the mutation; a generic
    // `origin: 'atlas'` is NOT enough, because Atlas completing a task SHOULD be
    // able to trigger a different commitment that watches it.
    if (event.correlationId && event.correlationId === intent.id) {
      summary.skipped += 1;
      appLog('[EventTriggers]', 'Self-trigger prevented', { id: intent.id, type: event.type, eventId: event.eventId });
      continue;
    }
    if (handledPairs.has(pairKey(intent.id, event.eventId))) {
      summary.skipped += 1;
      appLog('[EventTriggers]', 'Duplicate event occurrence ignored', { id: intent.id, eventId: event.eventId });
      continue;
    }
    markHandled(intent.id, event.eventId);

    const inner: IntentRunSummary = { evaluated: 1, fired: 0, expired: 0, failed: 0, deferred: 0, messages: [] };
    // One event stream, two commitment semantics, ONE evaluator each: a Routine
    // is dispatched to its action cycle, a Mission to the Mission evaluator.
    // Neither path is reimplemented here (Delivery 5 §18 / Delivery 6 §45).
    if (intent.commitmentKind === 'mission') {
      await evaluateMission(intent, now, inner, event);
    } else {
      await evaluateEventTriggeredCommitment(intent, now, inner, event);
    }
    summary.fired += inner.fired;
    summary.failed += inner.failed;
    summary.expired += inner.expired;
  }

  appLog('[EventTriggers]', `Domain event dispatched — ${event.type}`, {
    eventId: event.eventId,
    matched: summary.matched,
    fired: summary.fired,
    skipped: summary.skipped,
  });
  return summary;
}

let unsubscribe: (() => void) | null = null;

/**
 * Start listening. Owned by the autonomous agent's lifecycle: event-triggered
 * commitments are part of the same commitment layer the loop already evaluates,
 * and a user who disabled Atlas has disabled this too.
 */
export function startEventTriggers(): void {
  if (unsubscribe) return;
  unsubscribe = subscribeToDomainEvents((event) => { void handleDomainEvent(event); });
  appLog('[EventTriggers]', 'Semantic event triggers started');
}

export function stopEventTriggers(): void {
  if (unsubscribe) {
    unsubscribe();
    unsubscribe = null;
    appLog('[EventTriggers]', 'Semantic event triggers stopped');
  }
}

export function isEventTriggersRunning(): boolean {
  return unsubscribe !== null;
}
