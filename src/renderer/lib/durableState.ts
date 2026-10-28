/**
 * localStorage that survives a restore.
 *
 * Several services kept real records in **localStorage alone**: the decision and
 * action tracker (`gunnars_notebook_decisions_actions`) and the project state
 * manager's decisions and action items (`gunnars_notebook_projects`). Both used
 * to be written by `aiIntegration.processMeetingNoteWithAI`, reached from
 * `create_note` through `toolExecutor`. That producer was retired by V-10
 * containment: the analysis function now persists nothing, and existing rows are
 * kept as historical records. Any future producer must use the proposal and
 * approval path, not this module directly.
 *
 * localStorage is per-install browser storage. It is in no backup, survives no
 * reinstall, and is invisible to every Rust-side reader. A user could take a
 * "full backup", restore onto a new machine, and find those records gone with
 * nothing to say they had ever existed.
 *
 * This mirrors a key to the `app_state` table (schema v28) while keeping
 * localStorage as the synchronous cache the callers were written against. The
 * database is authoritative on read; the cache answers instantly and covers the
 * case where IPC is unavailable.
 *
 * **Use this only for data whose loss would cost the user work.** A collapsed
 * group, a view mode, a dismissed hint — those are UI preferences and belong in
 * plain localStorage, where losing them costs nothing and backing them up would
 * carry one machine's habits onto another.
 */
import { tauriAdapter } from './tauriAdapter';
import { appError } from '../store/useLogStore';

/** Keys mirrored to the database. Each one is records, not preferences. */
export const DURABLE_KEYS = {
  decisionsActions: 'gunnars_notebook_decisions_actions',
  projectState: 'gunnars_notebook_projects',
  /**
   * Model capability verification results (Phase 2). A verification outcome is a
   * record — it must survive a restore, and it must be the SAME record on the
   * next machine, not this machine's browser habit. See
   * `lib/atlasCapability/`.
   */
  capabilityResults: 'gunnars_notebook_capability_results',
  /**
   * Permission-relevant AI settings (trust level, proactive enablement, watcher
   * controls, rate limits). These are not cosmetic: losing them on a restore
   * silently re-enables or disables background autonomy. A dedicated durable
   * subset is backed up in `app_state`, while localStorage remains the
   * synchronous zustand cache.
   */
  autonomyPermissions: 'gunnars_notebook_autonomy_permissions',
  /**
   * The autonomous agent's goal definitions. These are monitoring instructions
   * the user wrote/kept, not a collapsed group: losing them on a reinstall or a
   * restore silently changes what Atlas is allowed to work on. Mirrored to
   * `app_state`; localStorage stays the synchronous cache.
   */
  autonomousGoals: 'gunnars_notebook_autonomous_goals',
  /**
   * Atlas JARVIS workflow runs (Phase B). A run is a RECORD — its plan,
   * completed steps, verified findings, approvals and estimated cost must
   * survive a restart and a restore, or a resumed workflow repeats AI work it
   * already paid for and may duplicate a write it already applied.
   *
   * Deliberately `app_state` rather than a new SQLite table: the value is a
   * bounded document, `app_state` is already in the backup and replaced on
   * restore, and this feature must not migrate the live database.
   */
  jarvisRuns: 'gunnars_notebook_jarvis_runs',
} as const;

export type DurableKey = (typeof DURABLE_KEYS)[keyof typeof DURABLE_KEYS];

/** Keys already hydrated this session, so the lift runs once. */
const hydrated = new Set<string>();

/** Hydrations currently in flight, so two callers await the SAME work. */
const inFlight = new Map<DurableKey, Promise<void>>();

/**
 * Read the cache. Synchronous, because every caller was written against
 * `localStorage.getItem` and rewriting them to async would spread through the
 * whole service for no gain — `hydrate()` is what makes the cache trustworthy.
 */
export function readDurable(key: DurableKey): string | null {
  try {
    return localStorage.getItem(key);
  } catch (e) {
    appError('[DurableState]', `Could not read ${key} from the cache`, { error: String(e) });
    return null;
  }
}

/**
 * Write both. localStorage first: it cannot fail in a way that loses the write,
 * and it keeps the value readable if the backend call throws.
 *
 * Returns the persistence promise. Most callers ignore it (a synchronous write
 * that must not stall the UI), but a caller for which "recorded" is a claim the
 * user will act on — a verification result, say — can AWAIT it, so completion
 * is only reported once the database has the value.
 */
export function writeDurable(key: DurableKey, value: string): Promise<boolean> {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    appError('[DurableState]', `Could not cache ${key}`, { error: String(e) });
  }
  // Resolves even on failure (the failure is reported, never swallowed) so an
  // awaiting caller finishes rather than hanging on a dead backend — but it
  // resolves to WHETHER the database took the value. A caller that advertises
  // "recorded" to the user must be able to tell: a promise that resolves
  // identically on success and failure let the capability card print
  // "Last checked <now>" for a record the database never received.
  return tauriAdapter
    .invoke('appState:set', { key, value })
    .then(() => true)
    .catch((e) => {
      appError('[DurableState]', `Could not persist ${key}`, { error: String(e) });
      return false;
    });
}

/**
 * Pull the stored value into the cache, once per key per session.
 *
 * The database wins when it has a value — that is what makes a restore work.
 * When it does not but the cache does, the cache is pushed down, which is how
 * records written before this existed get adopted rather than stranded.
 *
 * A caller that arrives while the boot hydration is still in flight awaits the
 * SAME promise instead of returning early — otherwise a reader (the capability
 * store, mounted from Settings) could read the cache before the database value
 * arrived and believe the record did not exist.
 */
export function hydrateDurable(key: DurableKey): Promise<void> {
  if (hydrated.has(key)) return Promise.resolve();
  const pending = inFlight.get(key);
  if (pending) return pending;

  const task = (async () => {
    try {
      const stored = await tauriAdapter.invoke<string | null>('appState:get', { key });
      if (stored != null && stored !== '') {
        try {
          localStorage.setItem(key, stored);
        } catch (e) {
          appError('[DurableState]', `Could not refresh the ${key} cache`, { error: String(e) });
        }
        return;
      }
      // Nothing stored yet — adopt whatever localStorage still holds.
      const local = readDurable(key);
      if (local) {
        await tauriAdapter.invoke('appState:set', { key, value: local });
      }
    } catch (e) {
      // A failed hydrate leaves the cache in place, which is the old behaviour.
      appError('[DurableState]', `Could not hydrate ${key}`, { error: String(e) });
    } finally {
      hydrated.add(key);
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, task);
  return task;
}

/** Hydrate every durable key. Called once at boot. */
export async function hydrateAllDurableState(): Promise<void> {
  await Promise.all(Object.values(DURABLE_KEYS).map(hydrateDurable));
}

/** Test seam. */
export const __testing = { hydrated };
