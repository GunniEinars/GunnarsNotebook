/**
 * B2 — the durable review baseline for "what changed since the previous review".
 *
 * A roll-up can only answer that question honestly if the application remembers
 * what was already shown. The tempting shortcut — a timestamp sentence in the
 * prompt — is not state: it survives no restart, cannot be scoped per project,
 * and makes the model the authority on what the user has seen.
 *
 * `app_state` is the durable home (`durableState.ts`'s rule: records go in the
 * database). The mark is monotonic and per project; one project's review never
 * advances another's.
 *
 * IT ADVANCES ON A COMPLETED-AND-PERSISTED TURN, NOT ON ANALYSIS.
 * `commitCompletedProjectReview` is called by the INTERACTIVE chat controller
 * only after the turn's answer has been PERSISTED and its final response has
 * been produced.
 *
 * This is deliberately NOT a read receipt: the app cannot prove the user read
 * the answer. The guarantee is exactly:
 *
 *   • the turn completed and was not cancelled;
 *   • the assistant message was persisted to the conversation;
 *   • a complete (non-partial) overview was read and carries a review mark.
 *
 * A background loop that reads an overview cannot advance it. A crash after
 * persistence can advance it without the user having read the text; that
 * weaker guarantee is the accurate one, and it must not be described as
 * delivery or as reading. A cancelled turn, a partial/failed read and a turn
 * with no persisted answer never advance it.
 *
 * The mark is `(at, id)`, not a clock reading: two rows updated in the same
 * millisecond are the ordinary case, and a timestamp alone would either repeat
 * them for ever or drop them for ever.
 */

import { tauriAdapter } from '../tauriAdapter';
import { appWarn } from '../../store/useLogStore';
import type { ReviewMark } from './types';

export const PROJECT_REVIEW_STATE_KEY = 'project_overview_review_state';

interface ProjectReviewState {
  projects: Record<string, ReviewMark>;
}

const EMPTY: ProjectReviewState = { projects: {} };

let cached: ProjectReviewState | null = null;
let writeChain: Promise<void> = Promise.resolve();
/**
 * Whether `cached` came from a successful `appState:get`. A failed read must
 * never be treated as an empty-but-authoritative record: persisting a state
 * built from it would overwrite every OTHER project's bookmark.
 */
let cacheReadable = false;

export interface ReviewCommitResult {
  committed: boolean;
  reason?: 'invalid' | 'not-advanced' | 'baseline-unreadable' | 'persist-failed';
  error?: string;
}

function coerceMark(raw: unknown): ReviewMark | null {
  const value = raw as { at?: unknown; id?: unknown } | null | undefined;
  const at = Number(value?.at);
  const id = typeof value?.id === 'string' ? value.id : '';
  if (!Number.isFinite(at) || at <= 0) return null;
  return { at, id };
}

function coerceState(raw: unknown): ProjectReviewState {
  const projects: Record<string, ReviewMark> = {};
  const source = (raw as { projects?: unknown } | null | undefined)?.projects;
  if (source && typeof source === 'object') {
    for (const [projectId, mark] of Object.entries(source as Record<string, unknown>)) {
      const coerced = coerceMark(mark);
      if (coerced && projectId) projects[projectId] = coerced;
    }
  }
  return { projects };
}

function after(a: ReviewMark, b: ReviewMark): boolean {
  if (a.at !== b.at) return a.at > b.at;
  return a.id > b.id;
}

/** The later of two marks; identity-preserving when nothing moves. */
export function laterReviewMark(
  current: ReviewMark | null,
  next: ReviewMark | null
): ReviewMark | null {
  if (!current) return next;
  if (!next) return current;
  return after(next, current) ? next : current;
}

async function loadState(): Promise<ProjectReviewState> {
  if (cached) return cached;
  try {
    const stored = await tauriAdapter.invoke<string | null>('appState:get', {
      key: PROJECT_REVIEW_STATE_KEY,
    });
    cached = stored ? coerceState(JSON.parse(stored)) : { ...EMPTY };
    cacheReadable = true;
  } catch (e) {
    // An unreadable baseline is not worth failing a read turn over: the worst
    // case is that "changed since" answers UNKNOWN again, which is truthful.
    // It is NOT cached — a later read may succeed, and a commit must never
    // build (and persist) a synthetic empty state from this failure.
    appWarn('[ProjectOverview]', 'Could not read the project review baseline', {
      error: String(e),
    });
    cacheReadable = false;
    return { ...EMPTY };
  }
  return cached;
}

/** The recorded review mark for one project, or null when it has never been reviewed. */
export async function loadProjectReviewMark(projectId: string): Promise<ReviewMark | null> {
  const id = String(projectId ?? '').trim();
  if (!id) return null;
  const state = await loadState();
  return state.projects[id] ?? null;
}

/**
 * Test-only: drop the in-memory cache so the next read comes from `app_state`.
 * The production cache is deliberately session-wide; a test that resets the
 * backing store must reset this too, or a monotonic commit correctly refuses to
 * rewrite a mark it already holds.
 */
export function __resetProjectReviewCacheForTests(): void {
  cached = null;
  cacheReadable = false;
  writeChain = Promise.resolve();
}

/**
 * Advance the project's baseline after a COMPLETED, PERSISTED interactive turn.
 *
 * Not a read receipt (see the module header). Monotonic: an out-of-order or
 * duplicated commit cannot move it backwards.
 *
 * THE CACHE FOLLOWS THE DURABLE WRITE, NEVER THE OTHER WAY ROUND. The previous
 * implementation mutated the in-memory record first and logged a failed
 * `appState:set`, so a persistence failure still looked committed for the rest
 * of the session (and a later "what changed since" was measured from a baseline
 * that would vanish on restart). Now the next state is built as a copy, sent to
 * `appState:set`, and installed in the cache ONLY after that call succeeds. On
 * failure the cache keeps the previous mark, the caller receives a truthful
 * result, and the next attempt retries.
 *
 * An unreadable baseline also refuses the commit: the state read failed, so the
 * merge cannot be proven safe, and persisting a synthetic empty state would
 * clobber every other project's bookmark.
 */
export async function commitCompletedProjectReview(
  projectId: string,
  mark: ReviewMark | null | undefined
): Promise<ReviewCommitResult> {
  const id = String(projectId ?? '').trim();
  const next = coerceMark(mark);
  if (!id || !next) return { committed: false, reason: 'invalid' };

  let result: ReviewCommitResult = { committed: false, reason: 'not-advanced' };
  writeChain = writeChain
    .then(async () => {
      const state = await loadState();
      if (!cacheReadable) {
        appWarn('[ProjectOverview]', 'Project review baseline not committed', {
          projectId: id,
          reason: 'the recorded baseline could not be read',
        });
        result = { committed: false, reason: 'baseline-unreadable' };
        return;
      }
      const current = state.projects[id] ?? null;
      const advanced = laterReviewMark(current, next);
      if (!advanced || (current && !after(advanced, current))) {
        result = { committed: false, reason: 'not-advanced' };
        return;
      }
      const nextState: ProjectReviewState = {
        projects: { ...state.projects, [id]: advanced },
      };
      try {
        await tauriAdapter.invoke('appState:set', {
          key: PROJECT_REVIEW_STATE_KEY,
          value: JSON.stringify(nextState),
        });
        // Durable write succeeded — only now may the session cache claim it.
        cached = nextState;
        cacheReadable = true;
        result = { committed: true };
      } catch (e) {
        appWarn('[ProjectOverview]', 'Could not persist the project review baseline', {
          projectId: id,
          error: String(e),
        });
        result = { committed: false, reason: 'persist-failed', error: String(e) };
      }
    })
    .catch((e) => {
      // A chain rejection must never poison every later commit.
      appWarn('[ProjectOverview]', 'Project review baseline commit failed', {
        projectId: id,
        error: String(e),
      });
      result = { committed: false, reason: 'persist-failed', error: String(e) };
    });
  await writeChain;
  return result;
}
