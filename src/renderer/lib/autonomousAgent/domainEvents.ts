/**
 * Semantic domain events — ATLAS_EVOLUTION_PLAN.md Delivery 5.
 *
 * A semantic event is a **deterministic fact emitted by application code** at the
 * moment a domain mutation completes. It is not a model interpretation, not a
 * natural-language guess, and not another Atlas identity. The whole point is that
 * Atlas should not have to wake up and rescan a project to rediscover *what
 * changed*: the mutating code already knows.
 *
 * This layer sits ALONGSIDE `DATA_CHANGED_EVENT` (which keeps its ~155 emit sites
 * and its broad-refresh/legacy role). `emitDataChanged()` remains the one write
 * boundary; when a caller can supply the bounded before/after it already has, the
 * SAME call also derives exactly one semantic event here. Callers that cannot
 * simply emit nothing semantic — a precise event is never invented.
 *
 * Persistence: events are **ephemeral** (Option A in the delivery brief). They
 * matter while the app is running; the scheduled Routine / autonomous cycle stays
 * the eventual-state safety net for anything missed while the app was closed. No
 * durable queue — this is a desktop PM app, not a message broker.
 *
 * Project and entity identity are **application-owned**. Every event carries the
 * canonical `projectId` and `entityId` the mutation owner already resolved. The
 * model is never asked which project an event belongs to.
 */

export type DomainOrigin = 'user' | 'atlas' | 'import' | 'api';

export type DomainEntityType = 'task' | 'rfi' | 'risk' | 'deliverable';

export type DomainEventType =
  | 'task.created'
  | 'task.updated'
  | 'task.completed'
  | 'task.due_date_changed'
  | 'rfi.created'
  | 'rfi.updated'
  | 'rfi.status_changed'
  | 'risk.created'
  | 'risk.status_changed'
  | 'deliverable.status_changed';

export interface DomainEventRegistryEntry {
  type: DomainEventType;
  entityType: DomainEntityType;
  /** Construction-PM wording — never the internal `entity.action` string in the UI. */
  label: string;
}

/**
 * The ONE event vocabulary. Validation, tool schemas and the Commitments UI all
 * derive from here — never a handwritten list in a second place.
 */
export const DOMAIN_EVENT_REGISTRY: readonly DomainEventRegistryEntry[] = [
  { type: 'task.created', entityType: 'task', label: 'Task created' },
  { type: 'task.completed', entityType: 'task', label: 'Task completed' },
  { type: 'task.due_date_changed', entityType: 'task', label: 'Task due date changed' },
  { type: 'task.updated', entityType: 'task', label: 'Task changed (other edit)' },
  { type: 'rfi.created', entityType: 'rfi', label: 'RFI created' },
  { type: 'rfi.status_changed', entityType: 'rfi', label: 'RFI status changed' },
  { type: 'rfi.updated', entityType: 'rfi', label: 'RFI changed (other edit)' },
  { type: 'risk.created', entityType: 'risk', label: 'Risk created' },
  { type: 'risk.status_changed', entityType: 'risk', label: 'Risk status changed' },
  { type: 'deliverable.status_changed', entityType: 'deliverable', label: 'Deliverable status changed' },
] as const;

export const DOMAIN_EVENT_TYPES: readonly DomainEventType[] = DOMAIN_EVENT_REGISTRY.map((e) => e.type);

const REGISTRY_BY_TYPE = new Map<string, DomainEventRegistryEntry>(
  DOMAIN_EVENT_REGISTRY.map((e) => [e.type, e]),
);

export function isDomainEventType(value: string): value is DomainEventType {
  return REGISTRY_BY_TYPE.has(value);
}

export function domainEventEntry(type: string): DomainEventRegistryEntry | undefined {
  return REGISTRY_BY_TYPE.get(type);
}

/** Human label for the Commitments UI / tool descriptions; falls back to the raw type. */
export function domainEventLabel(type: string): string {
  return REGISTRY_BY_TYPE.get(type)?.label ?? type;
}

export function domainEventsForEntity(entityType: DomainEntityType): DomainEventRegistryEntry[] {
  return DOMAIN_EVENT_REGISTRY.filter((e) => e.entityType === entityType);
}

export interface EventFilter {
  /** Watch one specific row. Canonical id, never a name. */
  entityId?: string;
  /** Watch every row of one entity type (bounded, deterministic). */
  entityType?: DomainEntityType;
}

/**
 * `event_filter` is opaque JSON; a malformed or absent filter means "any entity
 * of the event's own type", never a crash and never a broader match than asked.
 */
export function parseEventFilter(raw: string | null | undefined): EventFilter {
  try {
    const parsed = JSON.parse(raw || '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    const entityId = typeof parsed.entityId === 'string' && parsed.entityId.trim() ? parsed.entityId.trim() : undefined;
    const entityTypeRaw = typeof parsed.entityType === 'string' ? parsed.entityType.trim() : '';
    const entityType = (['task', 'rfi', 'risk', 'deliverable'] as const).includes(entityTypeRaw as DomainEntityType)
      ? (entityTypeRaw as DomainEntityType)
      : undefined;
    return { entityId, entityType };
  } catch {
    return {};
  }
}

export interface DomainEvent {
  /** Unique per emitted event — the same logical mutation never gets two ids. */
  eventId: string;
  type: DomainEventType;
  /** Canonical, application-resolved. Never fuzzy, never model-supplied. */
  projectId: string;
  entityType: DomainEntityType;
  entityId: string;
  occurredAt: string;
  /** Bounded change context. Only what a trigger needs to match, never a whole row. */
  previous?: Record<string, unknown>;
  current?: Record<string, unknown>;
  origin?: DomainOrigin;
  /**
   * Set when a commitment's own action caused this mutation. The trigger handler
   * refuses to fire that same commitment on it — the loop guard, not a hope.
   */
  correlationId?: string;
}

export type DomainEventListener = (event: DomainEvent) => void;

const listeners = new Set<DomainEventListener>();

/** Subscribe for the app session. Returns the unsubscribe function. */
export function subscribeToDomainEvents(listener: DomainEventListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test seam — the listener set is process-global. */
export function resetDomainEventListenersForTests(): void {
  listeners.clear();
}

let sequence = 0;
function nextEventId(): string {
  sequence += 1;
  return `de_${Date.now()}_${sequence}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Notify subscribers. A listener that throws must not stop the others or the mutation. */
export function publishDomainEvent(event: DomainEvent): void {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (e) {
      // Never let an event consumer break the write that produced the event.
      console.error('[DomainEvents] listener threw', e);
    }
  }
}

export interface MutationSemantics {
  entityType: DomainEntityType;
  action: 'create' | 'update' | 'delete' | 'write';
  entityId: string;
  /** Canonical project scope. Withheld → no event (an unscoped event is unusable). */
  projectId?: string;
  previous?: Record<string, unknown>;
  current?: Record<string, unknown>;
  origin?: DomainOrigin;
  correlationId?: string;
}

function changed(previous: Record<string, unknown> | undefined, current: Record<string, unknown> | undefined, key: string): boolean {
  if (!previous || !current) return false;
  return key in previous && key in current && previous[key] !== current[key];
}

/**
 * Derive the ONE most specific event for a mutation — or `null` when the
 * mutation carries no semantic meaning for the vocabulary.
 *
 * Exactly one event per logical mutation is deliberate (§7/§37): emitting both
 * `task.due_date_changed` and `task.updated` for one edit would let two Routines
 * fire for a single change. The rule is therefore "most specific wins", and
 * `*.updated` means "changed in some way OTHER than the specific events above".
 */
export function deriveDomainEvent(m: MutationSemantics): DomainEvent | null {
  if (!m.projectId || !m.entityId) return null;
  const entry = REGISTRY_BY_TYPE.get(`${m.entityType}.created`);
  const base = {
    projectId: m.projectId,
    entityType: m.entityType,
    entityId: m.entityId,
    occurredAt: new Date().toISOString(),
    ...(m.previous ? { previous: m.previous } : {}),
    ...(m.current ? { current: m.current } : {}),
    ...(m.origin ? { origin: m.origin } : {}),
    ...(m.correlationId ? { correlationId: m.correlationId } : {}),
  };

  let type: DomainEventType | null = null;

  if (m.action === 'create') {
    type = entry ? (entry.type as DomainEventType) : null;
  } else if (m.action === 'update') {
    const statusChanged = changed(m.previous, m.current, 'status');
    const currentStatus = m.current?.status;
    switch (m.entityType) {
      case 'task':
        // Completion is checked first: a task that is completed AND re-dated is
        // reported as `task.completed` (the more meaningful fact).
        if (statusChanged && currentStatus === 'done') type = 'task.completed';
        else if (changed(m.previous, m.current, 'dueDate')) type = 'task.due_date_changed';
        else type = 'task.updated';
        break;
      case 'rfi':
        type = statusChanged ? 'rfi.status_changed' : 'rfi.updated';
        break;
      case 'risk':
        // No `risk.updated` in the vocabulary — a non-status risk edit carries no
        // trigger anyone asked for, and inventing an event for it would be noise.
        type = statusChanged ? 'risk.status_changed' : null;
        break;
      case 'deliverable':
        type = statusChanged ? 'deliverable.status_changed' : null;
        break;
      default:
        type = null;
    }
  }
  // `delete`/'write' carry no vocabulary: an event for "the row is gone" is not
  // something a v1 trigger can act on. A watch whose entity disappears is
  // handled by the entity-existence check at evaluation time, not by an event.

  if (!type) return null;
  return { eventId: nextEventId(), type, ...base } as DomainEvent;
}

/** Derive (if possible) and publish. Returns the event that was published, or null. */
export function emitDomainEventForMutation(m: MutationSemantics): DomainEvent | null {
  const event = deriveDomainEvent(m);
  if (!event) return null;
  publishDomainEvent(event);
  return event;
}
