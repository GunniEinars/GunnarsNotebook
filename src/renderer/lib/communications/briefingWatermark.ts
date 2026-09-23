/**
 * THE BRIEFING WATERMARK — what "since we last spoke" actually means.
 *
 * WHY THIS EXISTS
 *
 * "Anything new since we spoke this morning?" and a plain repeated "what's new?"
 * are the two questions a PM asks most, and the app had no way to answer either
 * honestly. There is no memory of what was already shown, so either everything
 * is repeated (and the user stops reading) or nothing is (and the one thing that
 * changed is buried). Worse, the tempting shortcut — a timestamp sentence in the
 * prompt — is not state at all: it survives no restart, it cannot be scoped, and
 * it makes the model the authority on what the user has seen.
 *
 * WHAT THIS IS
 *
 * A durable, monotonic watermark per SCOPE (global, or one project), stored in
 * `app_state` — so it is in the database, in the backup, and survives a reinstall
 * (`durableState.ts`'s rule: records go in the database).
 *
 * THE FOUR RULES THAT MAKE IT CORRECT
 *
 *   1. **It only advances on DELIVERY.** Analysis finding something is not the
 *      same as the user being told. A watermark advanced by background work would
 *      silently swallow items the user never saw, which is the worst possible
 *      failure for this feature. `commitBriefing()` is therefore a separate call
 *      the caller makes only after the text reached the user.
 *
 *   2. **It is monotonic.** A watermark never moves backwards, so an out-of-order
 *      or duplicated delivery cannot resurrect old items.
 *
 *   3. **Ties break on ID, never on the timestamp alone.** Two messages at the
 *      same instant are the ordinary case (a digest hour, a meeting burst), and a
 *      watermark of "the timestamp" cannot separate them — the second is either
 *      re-shown forever or dropped forever. Every mark is `(at, id)` and the
 *      ordering is lexicographic on both.
 *
 *   4. **Scopes do not overwrite each other.** A project-scoped briefing must not
 *      advance the global mark, or asking about one project would hide everything
 *      else. They are separate entries in one durable record.
 */

import { tauriAdapter } from '../tauriAdapter';
import { appWarn } from '../../store/useLogStore';

/** The `app_state` key. One record holds every scope. */
export const BRIEFING_STATE_KEY = 'communication_briefing_state';

/**
 * A position in the stream, not a clock reading.
 *
 * `id` is required precisely so two items sharing `at` are still ordered. It is
 * a sort key, never a foreign key — nothing dereferences it.
 */
export interface BriefingMark {
  at: number;
  id: string;
}

export interface BriefingWatermarkState {
  /** The portfolio-wide scope. */
  global: BriefingMark | null;
  /** Per-project scopes, keyed by project id. */
  projects: Record<string, BriefingMark>;
}

const EMPTY: BriefingWatermarkState = { global: null, projects: {} };

/** Anything that can be ordered into the stream. */
export interface BriefingItem {
  at: number;
  id: string;
}

/**
 * Is `item` strictly after `mark`?
 *
 * The whole point of the pair. Equal timestamps compare on id; an absent mark is
 * "nothing has been shown", so everything is after it.
 */
export function isAfterMark(item: BriefingItem, mark: BriefingMark | null): boolean {
  if (!mark) return true;
  if (item.at !== mark.at) return item.at > mark.at;
  return String(item.id) > String(mark.id);
}

/** The furthest position in a set of items, or null when there are none. */
export function computeMark(items: BriefingItem[]): BriefingMark | null {
  let best: BriefingMark | null = null;
  for (const item of items) {
    if (!best || isAfterMark(item, best)) {
      best = { at: item.at, id: String(item.id) };
    }
  }
  return best;
}

/** The items that have NOT been presented yet, oldest first. */
export function unseenItems<T extends BriefingItem>(items: T[], mark: BriefingMark | null): T[] {
  return items
    .filter((item) => isAfterMark(item, mark))
    .sort((a, b) => (a.at !== b.at ? a.at - b.at : String(a.id).localeCompare(String(b.id))));
}

/**
 * Move a watermark forward, never backward.
 *
 * Returning the same object when nothing changes lets a caller use identity to
 * decide whether a write is needed.
 */
export function advanceMark(current: BriefingMark | null, next: BriefingMark | null): BriefingMark {
  if (!next) return current ?? ({ at: 0, id: '' } satisfies BriefingMark);
  if (!current) return next;
  return isAfterMark(next, current) ? next : current;
}

// ── Persistence ──────────────────────────────────────────────────────────────

let cached: BriefingWatermarkState | null = null;

function coerceMark(raw: any): BriefingMark | null {
  const at = Number(raw?.at);
  const id = typeof raw?.id === 'string' ? raw.id : '';
  if (!Number.isFinite(at) || at <= 0) return null;
  return { at, id };
}

function coerceState(raw: any): BriefingWatermarkState {
  const projects: Record<string, BriefingMark> = {};
  const source = raw?.projects && typeof raw.projects === 'object' ? raw.projects : {};
  for (const [projectId, mark] of Object.entries(source)) {
    const coerced = coerceMark(mark);
    if (coerced) projects[String(projectId)] = coerced;
  }
  return { global: coerceMark(raw?.global), projects };
}

/**
 * Read the watermark. Cached for the session after the first read — it is small,
 * it changes only when the app delivers a briefing, and every prompt assembly
 * asks for it.
 */
export async function loadBriefingWatermark(): Promise<BriefingWatermarkState> {
  if (cached) return cached;
  try {
    const stored = await tauriAdapter.invoke<string | null>('appState:get', { key: BRIEFING_STATE_KEY });
    cached = stored ? coerceState(JSON.parse(stored)) : { ...EMPTY };
  } catch (e) {
    // An unreadable watermark is not an error worth failing a turn over: the
    // worst case is that a briefing repeats, which is strictly better than one
    // being silently swallowed.
    appWarn('[Briefing]', 'Could not read the briefing watermark', { error: String(e) });
    cached = { ...EMPTY };
  }
  return cached;
}

/** The watermark for one scope: a project id, or `null` for the portfolio. */
export async function briefingMarkFor(projectId: string | null): Promise<BriefingMark | null> {
  const state = await loadBriefingWatermark();
  return projectId ? (state.projects[projectId] ?? null) : state.global;
}

/**
 * Commit a delivered briefing — the ONLY writer.
 *
 * Called after the text has reached the user, with the mark computed from the
 * items it actually contained. Deliberately not called by the analysis pipeline:
 * finding something is not telling someone.
 */
export async function commitBriefing(scope: { projectId: string | null }, mark: BriefingMark): Promise<void> {
  const state = await loadBriefingWatermark();
  const current = scope.projectId ? (state.projects[scope.projectId] ?? null) : state.global;
  const advanced = advanceMark(current, mark);
  if (current && advanced === current) return; // nothing to write

  const next: BriefingWatermarkState = scope.projectId
    ? { ...state, projects: { ...state.projects, [scope.projectId]: advanced } }
    : { ...state, global: advanced };
  cached = next;
  try {
    await tauriAdapter.invoke('appState:set', { key: BRIEFING_STATE_KEY, value: JSON.stringify(next) });
  } catch (e) {
    // The in-memory copy stays advanced for this session; a lost write costs a
    // repeated item after a restart, never a swallowed one.
    appWarn('[Briefing]', 'Could not persist the briefing watermark', { error: String(e) });
  }
}

/** Test seam — the module caches per session by design. */
export function __resetBriefingWatermark(): void {
  cached = null;
}
