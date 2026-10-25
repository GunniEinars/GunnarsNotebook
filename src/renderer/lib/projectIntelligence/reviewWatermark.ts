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
 * IT ADVANCES ON DELIVERY, NOT ON ANALYSIS. `commitDeliveredProjectReview` is
 * called by the INTERACTIVE chat controller only after an answer that used the
 * overview has reached the user — the same rule as the communications briefing
 * watermark. A background loop that reads an overview cannot swallow changes
 * the user never saw.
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
  } catch (e) {
    // An unreadable baseline is not worth failing a read turn over: the worst
    // case is that "changed since" answers UNKNOWN again, which is truthful.
    appWarn('[ProjectOverview]', 'Could not read the project review baseline', {
      error: String(e),
    });
    cached = { ...EMPTY };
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
 * Advance the project's baseline after a delivered overview.
 *
 * Monotonic: an out-of-order or duplicated delivery cannot move it backwards.
 * The in-memory copy advances first, so a failed persistence run repeats an
 * item after a restart rather than swallowing one.
 */
export async function commitDeliveredProjectReview(
  projectId: string,
  mark: ReviewMark | null | undefined
): Promise<void> {
  const id = String(projectId ?? '').trim();
  const next = coerceMark(mark);
  if (!id || !next) return;

  writeChain = writeChain
    .then(async () => {
      const state = await loadState();
      const current = state.projects[id] ?? null;
      const advanced = laterReviewMark(current, next);
      if (!advanced || (current && !after(advanced, current))) return;
      state.projects[id] = advanced;
      try {
        await tauriAdapter.invoke('appState:set', {
          key: PROJECT_REVIEW_STATE_KEY,
          value: JSON.stringify(state),
        });
      } catch (e) {
        appWarn('[ProjectOverview]', 'Could not persist the project review baseline', {
          projectId: id,
          error: String(e),
        });
      }
    })
    .catch((e) => {
      appWarn('[ProjectOverview]', 'Project review baseline commit failed', {
        projectId: id,
        error: String(e),
      });
    });
  await writeChain;
}
