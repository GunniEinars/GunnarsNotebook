/**
 * Phase 1 — what the app learned about model structural compatibility, in
 * bounded facts and ZERO content.
 *
 * The review's limitation 11 is a compatibility problem: each model writes
 * structure its own way, and a new way costs a turn. Learning which shapes
 * appear — and whether normalization or repair handled them — is the only way
 * to see the problem shrink. That learning must not become a second copy of the
 * user's documents in a log file, so every event here is counts, codes, key
 * NAMES and provider identity. Document text never enters.
 *
 * Two readers:
 *   • the in-app log (`[ArtifactStructure]` lines) for a person debugging a turn;
 *   • a bounded in-memory ring on `globalThis.__gnArtifactCompat` for the live
 *     compatibility harness, which scores real provider runs without touching
 *     the database (read-only, session-scoped, gone when the app exits).
 */

import { appLog, appWarn } from '../../store/useLogStore';

export interface ArtifactStructureEvent {
  at: number;
  operation: 'create_artifact' | 'edit_artifact';
  /** `normalize.ts`'s classification, or a repair-terminal code. */
  classification: string;
  errorCode?: string;
  provider?: string;
  model?: string;
  /** Structural key NAMES seen on the raw items — model vocabulary, no values. */
  shapeKeys?: string[];
  counts?: {
    rawItems?: number;
    blocks?: number;
    idsAssigned?: number;
    shapesRead?: number;
    linksLifted?: number;
    issues?: number;
  };
  repair?: {
    attempted: boolean;
    outcome: string;
    latencyMs?: number;
    /** Content tokens that differed, both directions. Never the tokens. */
    changedTokens?: number;
  } | null;
  latencyMs?: number;
}

const MAX_EVENTS = 100;
const events: ArtifactStructureEvent[] = [];

/**
 * Record one structural outcome. Never throws, never blocks: observability must
 * not be able to fail a write. A `schema_validation_error` without a successful
 * repair is warned (it costs the user a turn); everything else is information.
 */
export function recordArtifactStructureEvent(event: ArtifactStructureEvent): ArtifactStructureEvent {
  const bounded: ArtifactStructureEvent = {
    ...event,
    shapeKeys: event.shapeKeys?.slice(0, 24),
  };
  events.push(bounded);
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);

  const summary =
    `${bounded.classification}` +
    (bounded.errorCode ? `/${bounded.errorCode}` : '') +
    (bounded.provider ? ` · ${bounded.provider}/${bounded.model ?? '?'}` : '') +
    (bounded.counts ? ` · ${bounded.counts.rawItems ?? '?'}→${bounded.counts.blocks ?? '?'} blocks` : '') +
    (bounded.repair?.attempted ? ` · repair ${bounded.repair.outcome}` : '') +
    (bounded.latencyMs !== undefined ? ` · ${bounded.latencyMs}ms` : '') +
    (bounded.shapeKeys?.length ? ` · keys[${bounded.shapeKeys.join(',')}]` : '');

  if (bounded.classification === 'canonical_success') {
    appLog('[ArtifactStructure]', summary);
  } else if (bounded.classification === 'known_variant_normalized') {
    appLog('[ArtifactStructure]', summary);
  } else {
    appWarn('[ArtifactStructure]', summary);
  }
  return bounded;
}

/** The ring, oldest first — the live harness's read path. */
export function artifactStructureEvents(): ArtifactStructureEvent[] {
  return events.slice();
}

export function clearArtifactStructureEvents(): void {
  events.length = 0;
}

declare global {
  // eslint-disable-next-line no-var
  var __gnArtifactCompat: { version: number; events: () => ArtifactStructureEvent[] } | undefined;
}

/**
 * Expose the ring read-only for the harness. Deliberately a getter, not the
 * array: a harness (or anything else on the page) cannot mutate app state
 * through it.
 */
export function installArtifactStructureTelemetry(): void {
  try {
    (globalThis as any).__gnArtifactCompat = {
      version: 1,
      events: () => artifactStructureEvents(),
    };
  } catch {
    // A page that refuses the global loses the harness read path, not the app.
  }
}
