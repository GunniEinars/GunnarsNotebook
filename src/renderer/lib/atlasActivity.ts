/**
 * Atlas Activity — ATLAS_EVOLUTION_PLAN.md Delivery 7.
 *
 * One durable, structured ledger of what Atlas actually DID or OBSERVED. Three
 * surfaces, one source of truth:
 *
 *   COMMITMENTS  what Atlas is responsible for   (`scheduled_intents`)
 *   ACTIVITY     what Atlas did or noticed       (`atlas_activity`, this module)
 *   INBOX        what needs the user             (a QUERY over Activity, never a table)
 *
 * Rules this module exists to enforce:
 *   - **One writer.** Every production surface records through
 *     `recordAtlasActivity`. Nothing inserts rows itself.
 *   - **One label owner.** Wording for an event type lives in the registry
 *     below, never spread across the Mission evaluator, the Routine runner, the
 *     UI and the Telegram formatter.
 *   - **Structural classification.** Whether something REQUIRES ATTENTION is a
 *     property of the event type, decided here. Nothing ever infers it from the
 *     message text.
 *   - **Structural idempotency.** The dedupe key is
 *     `eventType|sourceId|occurrenceId`, so a duplicate event, a retried
 *     occurrence, a doubled transition or a UI refresh all collapse onto one row
 *     in the database — never by comparing generated wording.
 *   - **No debug tracing.** Only meaningful transitions. A Mission reevaluation
 *     that changed nothing, a Routine cycle with no finding, an unmatched event
 *     and every `DATA_CHANGED_EVENT` record NOTHING. An Activity feed that
 *     records everything is useless immediately.
 */

import { ipc } from './ipc';
import { emitDataChanged } from './toolExecutor';
import { appError } from '../store/useLogStore';
import type { AtlasActivity } from './bindings';

export type ActivityCategory = 'mission' | 'routine' | 'watch' | 'skill' | 'system';
export type ActivitySeverity = 'info' | 'attention' | 'warning' | 'error';

export interface ActivityRegistryEntry {
  eventType: string;
  category: ActivityCategory;
  severity: ActivitySeverity;
  /** Decided HERE from the event type — never inferred from wording. */
  requiresAttention: boolean;
}

/**
 * The bounded first vocabulary. Adding an event type means adding a row here —
 * and the type is then validated, rendered and classified from this one place.
 */
export const ATLAS_ACTIVITY_REGISTRY: readonly ActivityRegistryEntry[] = [
  { eventType: 'mission.needs_attention', category: 'mission', severity: 'attention', requiresAttention: true },
  { eventType: 'mission.completed', category: 'mission', severity: 'info', requiresAttention: false },
  { eventType: 'mission.blocked', category: 'mission', severity: 'warning', requiresAttention: true },
  // Delivery 9 — the outcome of an APPROVED action proposal. Applied is
  // informational (the attention item already told the user about it); a failure
  // needs them, because a delegated action did not happen.
  { eventType: 'mission.action_applied', category: 'mission', severity: 'info', requiresAttention: false },
  { eventType: 'mission.action_failed', category: 'mission', severity: 'warning', requiresAttention: true },
  { eventType: 'routine.result_material', category: 'routine', severity: 'info', requiresAttention: true },
  { eventType: 'routine.failed', category: 'routine', severity: 'warning', requiresAttention: true },
  { eventType: 'routine.blocked', category: 'routine', severity: 'warning', requiresAttention: true },
  { eventType: 'watch.triggered', category: 'watch', severity: 'info', requiresAttention: false },
  { eventType: 'watch.failed', category: 'watch', severity: 'warning', requiresAttention: true },
  { eventType: 'system.delivery_failed', category: 'system', severity: 'warning', requiresAttention: true },
] as const;

const REGISTRY_BY_TYPE = new Map<string, ActivityRegistryEntry>(
  ATLAS_ACTIVITY_REGISTRY.map((e) => [e.eventType, e]),
);

export const ATLAS_ACTIVITY_TYPES: readonly string[] = ATLAS_ACTIVITY_REGISTRY.map((e) => e.eventType);

export function isActivityEventType(value: string): boolean {
  return REGISTRY_BY_TYPE.has(value);
}

export function activityEntry(eventType: string): ActivityRegistryEntry | undefined {
  return REGISTRY_BY_TYPE.get(eventType);
}

/** Human label for a bare event type — the registry is the one owner of wording. */
export function activityEventLabel(eventType: string): string {
  const map: Record<string, string> = {
    'mission.needs_attention': 'Mission needs attention',
    'mission.completed': 'Mission completed',
    'mission.blocked': 'Mission blocked',
    'mission.action_applied': 'Atlas applied an approved action',
    'mission.action_failed': 'An approved action could not be applied',
    'routine.result_material': 'Routine found something',
    'routine.failed': 'Routine could not complete',
    'routine.blocked': 'Routine stopped',
    'watch.triggered': 'Watch triggered',
    'watch.failed': 'Watch failed',
    'system.delivery_failed': 'Could not deliver a message',
  };
  return map[eventType] ?? eventType.replace(/[._]/g, ' ');
}

export interface RecordActivityInput {
  eventType: string;
  /** Canonical project scope from the execution that produced this. Never text. */
  projectId?: string | null;
  title: string;
  summary?: string;
  sourceType?: string;
  sourceId?: string;
  entityType?: string;
  entityId?: string;
  /**
   * The OCCURRENCE this event belongs to — a structural identity, e.g. a
   * Routine's `fireAt`, an event id, or a state transition label. Together with
   * `sourceId` and the event type it forms the dedupe key.
   */
  occurrenceId?: string;
  correlationId?: string;
  deliveryState?: string;
  metadata?: Record<string, unknown>;
  /** Overrides the registry default ONLY when an event type genuinely varies. */
  severity?: ActivitySeverity;
  requiresAttention?: boolean;
}

/**
 * The ONE writer. Records from verified structural outcomes — call it AFTER the
 * transition committed, never because a model claimed something happened.
 *
 * Fire-and-forget by design: an Activity write must never be able to break the
 * execution that produced it, and a failure is logged rather than thrown.
 */
export function recordAtlasActivity(input: RecordActivityInput): void {
  // Fire-and-forget must also mean "cannot throw": an Activity write may never
  // break the execution that produced it, and a partially-available IPC surface
  // must degrade to a log line rather than propagate into a Mission cycle.
  try {
    const entry = REGISTRY_BY_TYPE.get(input.eventType);
    if (!entry) {
      appError('[AtlasActivity]', 'Unknown Activity event type — not recorded', { eventType: input.eventType });
      return;
    }

    const data = {
      projectId: input.projectId ?? null,
      category: entry.category,
      eventType: input.eventType,
      severity: input.severity ?? entry.severity,
      requiresAttention: input.requiresAttention ?? entry.requiresAttention,
      title: input.title,
      summary: input.summary ?? '',
      sourceType: input.sourceType ?? '',
      sourceId: input.sourceId ?? '',
      entityType: input.entityType ?? '',
      entityId: input.entityId ?? '',
      occurrenceId: input.occurrenceId ?? '',
      correlationId: input.correlationId ?? '',
      deliveryState: input.deliveryState ?? '',
      metadata: input.metadata ?? {},
      dedupeKey: `${input.eventType}|${input.sourceId ?? ''}|${input.occurrenceId ?? ''}`,
    };

    void ipc.atlasActivity
      .create(data)
      .then(() => {
        // Live UI update — the panel refreshes through the existing data-changed
        // mechanism rather than polling the database.
        emitDataChanged({ type: 'all', action: 'write', projectId: data.projectId ?? undefined });
      })
      .catch((e) => {
        appError('[AtlasActivity]', 'Could not record Activity', { eventType: input.eventType, error: String(e) });
      });
  } catch (e) {
    appError('[AtlasActivity]', 'Could not record Activity', { eventType: input.eventType, error: String(e) });
  }
}

/**
 * Deterministic auto-resolution (§14): the issue provably cleared, so its
 * attention item leaves the Inbox. The historical row is untouched and remains
 * visible — this is NOT acknowledgement, and it never rewrites history.
 */
export async function resolveActivityForSource(sourceId: string, eventType?: string): Promise<number> {
  try {
    return (await ipc.atlasActivity.resolveBySource(sourceId, eventType)) ?? 0;
  } catch (e) {
    appError('[AtlasActivity]', 'Could not auto-resolve Activity', { sourceId, eventType, error: String(e) });
    return 0;
  }
}

export interface LoadActivityOptions {
  projectId?: string;
  onlyAttention?: boolean;
  includeResolved?: boolean;
  limit?: number;
}

export async function loadAtlasActivity(options: LoadActivityOptions = {}): Promise<AtlasActivity[]> {
  return (
    (await ipc.atlasActivity.list(
      options.projectId,
      options.onlyAttention,
      options.includeResolved ?? true,
      options.limit ?? 60,
    )) ?? []
  );
}

export async function loadAttentionCount(projectId?: string): Promise<number> {
  return (await ipc.atlasActivity.attentionCount(projectId)) ?? 0;
}

/** Acknowledge = "I have seen this / I am taking responsibility". It changes NO project state. */
export async function acknowledgeActivity(id: string): Promise<void> {
  await ipc.atlasActivity.acknowledge(id);
  emitDataChanged({ type: 'all', action: 'write' });
}
