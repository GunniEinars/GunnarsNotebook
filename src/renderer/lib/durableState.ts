/**
 * localStorage that survives a restore.
 *
 * Several services kept real records in **localStorage alone**: the decision and
 * action tracker (`gunnars_notebook_decisions_actions`) and the project state
 * manager's decisions and action items (`gunnars_notebook_projects`). Both are
 * written by `aiIntegration.processMeetingNotes`, which Atlas reaches through
 * `toolExecutor` — so they are agent-authored records of what a meeting decided
 * and who owes what.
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
} as const;

export type DurableKey = (typeof DURABLE_KEYS)[keyof typeof DURABLE_KEYS];

/** Keys already hydrated this session, so the lift runs once. */
const hydrated = new Set<string>();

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
 */
export function writeDurable(key: DurableKey, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (e) {
    appError('[DurableState]', `Could not cache ${key}`, { error: String(e) });
  }
  // Not awaited: callers are synchronous by design and a persistence failure
  // must not stall the UI. It is reported, never swallowed.
  void tauriAdapter.invoke('appState:set', { key, value }).catch((e) => {
    appError('[DurableState]', `Could not persist ${key}`, { error: String(e) });
  });
}

/**
 * Pull the stored value into the cache, once per key per session.
 *
 * The database wins when it has a value — that is what makes a restore work.
 * When it does not but the cache does, the cache is pushed down, which is how
 * records written before this existed get adopted rather than stranded.
 */
export async function hydrateDurable(key: DurableKey): Promise<void> {
  if (hydrated.has(key)) return;
  hydrated.add(key);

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
  }
}

/** Hydrate every durable key. Called once at boot. */
export async function hydrateAllDurableState(): Promise<void> {
  await Promise.all(Object.values(DURABLE_KEYS).map(hydrateDurable));
}

/** Test seam. */
export const __testing = { hydrated };
