/**
 * PROJECT VISIBILITY — what the everyday views show.
 *
 * A Frozen or Closed project has been put down on purpose. Its tasks, RFIs,
 * risks and meetings must stop competing for attention in the cross-project
 * views — the Tasks page, every register, the calendar, the dashboard — or the
 * Freeze/Close controls only change what Atlas does, not what the PM sees, and
 * a closed job's "overdue" tasks keep shouting from the dashboard for ever.
 *
 * This is a DISPLAY rule, deliberately separate from `projectLifecycle.ts`'s
 * AUTHORITY rule, and the two differ on purpose:
 *
 *   • Only FROZEN and CLOSED are parked. An UNKNOWN lifecycle is NOT hidden:
 *     authority fails closed on it, but hiding a project's work because of a
 *     typo in one column would make data vanish with no explanation. It stays
 *     visible (and badged) until someone sets it.
 *   • A finished STATUS (archived/completed/cancelled) is not this module's
 *     business either — those views already had their own status filters, and
 *     widening them silently would be a behaviour change nobody asked for.
 *
 * NOTHING IS REMOVED, ONLY SET ASIDE:
 *
 *   • one app-wide switch shows parked projects again (`showParked`);
 *   • choosing a parked project explicitly in a page's project filter shows
 *     its rows — asking for a project by name is looking at it on purpose;
 *   • the project's own page always shows everything (those embeds pass their
 *     project, so this filter is never applied there);
 *   • rows with no project, or a project that no longer exists, stay visible.
 *
 * Pure: no IPC, no store. The React side is `useProjectVisibility`.
 */

import { lifecycleOf, type LifecycleCarrier } from './projectLifecycle';

/** Frozen or Closed — set aside from the everyday views. */
export function isParkedProject(project: LifecycleCarrier | null | undefined): boolean {
  const state = lifecycleOf(project);
  return state === 'frozen' || state === 'closed';
}

/** The ids of every parked project in a list. */
export function parkedProjectIds(
  projects: Array<(LifecycleCarrier & { id: string }) | null | undefined> | null | undefined,
): Set<string> {
  const out = new Set<string>();
  for (const p of projects ?? []) if (p && isParkedProject(p)) out.add(String(p.id));
  return out;
}

export interface VisibilityOptions {
  /** The app-wide "show frozen and closed projects" switch. */
  showParked: boolean;
  /**
   * A project the page is explicitly filtered to (or scoped to). Its rows are
   * never hidden, even when it is parked. `'all'`/empty means no explicit pick.
   */
  explicitProjectId?: string | null;
}

export interface VisibilityResult<T> {
  visible: T[];
  /** How many rows were set aside — the notice says so, never silently. */
  hiddenCount: number;
}

/**
 * Split rows into what the view shows and what it set aside.
 *
 * `projectIdOf` reads the row's project; a row may carry it under either
 * spelling, which the caller resolves (the legacy `??` rule).
 */
export function partitionByProjectVisibility<T>(
  rows: readonly T[] | null | undefined,
  projectIdOf: (row: T) => string | null | undefined,
  parked: ReadonlySet<string>,
  options: VisibilityOptions,
): VisibilityResult<T> {
  const list = rows ?? [];
  if (options.showParked || parked.size === 0) return { visible: [...list], hiddenCount: 0 };
  const explicit = options.explicitProjectId && options.explicitProjectId !== 'all' ? options.explicitProjectId : null;
  const visible: T[] = [];
  let hiddenCount = 0;
  for (const row of list) {
    const pid = projectIdOf(row);
    if (pid && parked.has(String(pid)) && String(pid) !== explicit) {
      hiddenCount += 1;
    } else {
      visible.push(row);
    }
  }
  return { visible, hiddenCount };
}

/**
 * The projects a view should LIST (cards, dropdown filters, per-project
 * widgets). Same rule, applied to the projects themselves.
 */
export function visibleProjects<P extends LifecycleCarrier & { id: string }>(
  projects: readonly P[] | null | undefined,
  options: VisibilityOptions,
): VisibilityResult<P> {
  return partitionByProjectVisibility(
    projects,
    (p) => (isParkedProject(p) ? p.id : null),
    parkedProjectIds(projects as P[]),
    options,
  );
}

/**
 * Rows on projects that are NOT parked — for PROACTIVE surfaces (alerts,
 * notifications, the morning brief), which never count a frozen or closed
 * project's work, whatever the viewing switch says: showing parked projects is
 * a way to LOOK at them, not permission to nag about them.
 */
export function rowsOnLiveProjects<T>(
  rows: readonly T[] | null | undefined,
  projectIdOf: (row: T) => string | null | undefined,
  projects: Array<(LifecycleCarrier & { id: string }) | null | undefined> | null | undefined,
): T[] {
  return partitionByProjectVisibility(rows, projectIdOf, parkedProjectIds(projects), { showParked: false }).visible;
}
