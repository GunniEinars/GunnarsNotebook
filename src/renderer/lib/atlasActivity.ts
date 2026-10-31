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
import { formatTime } from './dateFormat';
import type { AtlasActivity } from './bindings';

export type ActivityCategory = 'mission' | 'routine' | 'watch' | 'skill' | 'system' | 'communication';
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
  // A due commitment whose message was refused by the delivery quality gate.
  // Nothing reached the user, so it is an attention item rather than an outcome:
  // the row is resolved truthfully, and this is the visible trace that it was
  // not delivered.
  {
    eventType: 'commitment.delivery_blocked',
    category: 'system',
    severity: 'warning',
    requiresAttention: true,
  },
  // B3 — a delivery attempt began but was never confirmed (the app stopped
  // between "send started" and "send confirmed"). It is NOT re-sent
  // automatically; this is the durable, user-visible evidence and the row is
  // left available for an explicit retry.
  {
    eventType: 'commitment.delivery_unconfirmed',
    category: 'system',
    severity: 'warning',
    requiresAttention: true,
  },
  // Closure pass (Foundation v1) — the ONE watch-visible outcome. A notify-only
  // watch that fires while the user is away and whose external push fails used to
  // leave NO durable trace at all, which contradicts the whole point of Activity.
  // Emitted once per fire occurrence, before/independently of delivery, so the
  // occurrence survives a failed Telegram push.
  { eventType: 'watch.triggered', category: 'watch', severity: 'info', requiresAttention: false },
  // Live Communications Intelligence — the trace of what Atlas did with the
  // mailbox. Deliberately NOT one row per poll, per irrelevant message or per
  // unchanged message: only these six events exist, and each records a real
  // transition.
  //
  // `communication.associated` is informational — the evidence list is the surface
  // that shows it, and the ledger's job is to answer "which mail did Atlas put on
  // this project". An ASSOCIATION QUESTION (two real projects) is one of the few
  // things that genuinely belongs in the Inbox (§43), so it asks for attention and
  // is auto-resolved the moment the PM answers.
  { eventType: 'communication.associated', category: 'communication', severity: 'info', requiresAttention: false },
  {
    eventType: 'communication.association_ambiguous',
    category: 'communication',
    severity: 'attention',
    requiresAttention: true,
  },
  { eventType: 'communication.proposal_created', category: 'communication', severity: 'info', requiresAttention: false },
  { eventType: 'communication.proposal_applied', category: 'communication', severity: 'info', requiresAttention: false },
  {
    eventType: 'communication.proposal_failed',
    category: 'communication',
    severity: 'warning',
    requiresAttention: true,
  },
  { eventType: 'communication.proposal_declined', category: 'communication', severity: 'info', requiresAttention: false },
  {
    eventType: 'communication.proposal_superseded',
    category: 'communication',
    severity: 'info',
    requiresAttention: false,
  },
  // A message Atlas could not read after N attempts. Warning, not attention: it is
  // a diagnostic the log viewer should show, and nothing is waiting on the PM.
  { eventType: 'communication.analysis_failed', category: 'communication', severity: 'warning', requiresAttention: false },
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
    'commitment.delivery_blocked': 'A commitment could not be delivered',
    'commitment.delivery_unconfirmed': 'A commitment delivery could not be confirmed',
    'watch.triggered': 'Watch triggered',
    // Communications — wording a PM reads, never architecture terms.
    'communication.associated': 'Linked to this project',
    'communication.association_ambiguous': 'Needs a project',
    'communication.proposal_created': 'A possible update was found',
    'communication.proposal_applied': 'An approved update was applied',
    'communication.proposal_failed': 'An approved update could not be applied',
    'communication.proposal_declined': 'A proposed update was declined',
    'communication.proposal_superseded': 'A proposed update was replaced',
    'communication.analysis_failed': 'A message could not be read',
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

// ── "What have you done today?" ──────────────────────────────────────────────

export interface ActivityReadWindow {
  startMs: number;
  endMs: number;
  /** e.g. `11.09.2026` — rendered by the caller from its own date resolution. */
  label: string;
}

/**
 * Render recorded Activity for a period. Only recorded rows are ever shown —
 * an empty result says so rather than inventing a summary from conversation
 * history, which is the one thing this surface must never do.
 */
export function renderActivityForUser(
  rows: AtlasActivity[],
  window: ActivityReadWindow,
  projectNames: Map<string, string> = new Map(),
  maxRows = 15,
): string {
  const inWindow = rows
    .filter((r) => Number(r.createdAt) >= window.startMs && Number(r.createdAt) <= window.endMs)
    .sort((a, b) => Number(b.createdAt) - Number(a.createdAt));

  if (inWindow.length === 0) {
    return `Atlas activity — ${window.label}: nothing recorded. No action or observation was recorded by Atlas in this period.`;
  }

  const lines = inWindow.slice(0, maxRows).map((row) => {
    const time = formatTime(row.createdAt, '');
    const label = activityEventLabel(String(row.eventType ?? ''));
    const project = row.projectId ? projectNames.get(String(row.projectId)) : '';
    const summary = String(row.summary ?? '').trim();
    const title = String(row.title ?? '').trim();
    const detail = title && summary && !title.includes(summary) ? `${title}: ${summary}` : title || summary;
    return (
      `• ${time ? `[${time}] ` : ''}${label}` +
      (detail ? ` — ${detail}` : '') +
      (project ? ` (${project})` : '')
    );
  });

  const more = inWindow.length > maxRows ? `\n… and ${inWindow.length - maxRows} more.` : '';
  return `Atlas activity — ${window.label}: ${inWindow.length} recorded.\n${lines.join('\n')}${more}`;
}
