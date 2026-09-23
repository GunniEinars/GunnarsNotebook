/**
 * PROJECT LIFECYCLE — the one deterministic answer to "may Atlas manage this?"
 *
 * WHY THIS MODULE EXISTS
 *
 * The application grew five copies of the same expression —
 * `!['completed','archived','cancelled'].includes(p.status)` — in the inbox
 * watcher, the calendar watcher, the calendar sense and the communications
 * pipeline, plus a sixth, differently-worded pair in `CapacityView`. They agreed
 * by coincidence, which is not a property. Worse, they answered only "is this a
 * project to look at", and NOTHING in the app answered the question the release
 * actually needs: may Atlas CHANGE it, autonomously, right now.
 *
 * That question now has one owner. Every consequential Atlas path calls into
 * `projectAuthority()` (or one of its predicates), so `if (status === 'frozen')`
 * checks scattered through unrelated files — the precise shape that let ~20
 * hand-rolled RFI "open" tests drift apart — cannot reappear.
 *
 * THE TWO AXES, AND WHY THEY ARE SEPARATE
 *
 *   • `status`    — descriptive. planning | active | on_hold | completed |
 *                   archived | cancelled. The user's own milestone vocabulary.
 *   • `lifecycle` — operational authority. active | frozen | closed. An
 *                   instruction to Atlas, not a description of the work.
 *
 * A project can legitimately be `on_hold` and Active (paused work Atlas still
 * manages) or `active` and Frozen (live work Atlas has been told to leave
 * alone). Collapsing them would make every existing `on_hold` project silently
 * unmanaged — a behaviour change nobody asked for.
 *
 * Authority is therefore the AND of the two: the lifecycle must be Active AND
 * the status must not be terminal. The status half is what the six duplicated
 * filters already implemented, preserved exactly, so this module is a
 * consolidation and not a behaviour change for existing projects.
 *
 * FAIL-SAFE DIRECTION, DELIBERATELY CHOSEN
 *
 * An UNKNOWN lifecycle value reads as **Active**, and an unknown status reads as
 * **open** (the same asymmetry as `taskStatus.ts` / `riskStatus.ts`: losing a
 * project off Atlas's board is worse than managing one extra). The opposite
 * default would mean a typo written straight into the column, or a future
 * vocabulary this build does not know, silently switches Atlas off for a live
 * project and says nothing.
 *
 * READING IS NEVER GATED. A frozen or closed project stays fully readable — its
 * registers, its correspondence, its history — because "Atlas must not manage
 * it" is not "the PM may not ask about it". Only mutation, proposals and
 * Missions are refused.
 */

/** The three operational states. */
export const PROJECT_LIFECYCLE_STATES = ['active', 'frozen', 'closed'] as const;
export type ProjectLifecycleState = (typeof PROJECT_LIFECYCLE_STATES)[number];

/** A new project, and every project that predates schema v38, is Active. */
export const DEFAULT_PROJECT_LIFECYCLE: ProjectLifecycleState = 'active';

/**
 * Project statuses that mean the project is finished with.
 *
 * Spread from the register vocabulary rather than retyped (`registerStatus.ts`
 * owns `PROJECT_STATUSES`); this list is deliberately a subset of it, so a value
 * that is not in the vocabulary can never accidentally become terminal.
 */
export const TERMINAL_PROJECT_STATUSES: readonly string[] = ['completed', 'archived', 'cancelled'];

/** Anything carrying the two fields authority is derived from. */
export interface LifecycleCarrier {
  lifecycle?: string | null;
  status?: string | null;
}

/**
 * Read the lifecycle off a row.
 *
 * `on-hold`/`on_hold` are the same project-status spellings the boot migration
 * folds; they are NOT lifecycle values and never have been. An unrecognised
 * value is Active — see the fail-safe note above — with one exception: the two
 * states this module owns are matched on a trimmed lowercase form so a hand-
 * written `'Frozen'` still freezes rather than silently managing.
 */
export function normalizeProjectLifecycle(raw: string | null | undefined): ProjectLifecycleState {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (value === 'frozen') return 'frozen';
  if (value === 'closed') return 'closed';
  return 'active';
}

export function lifecycleOf(project: LifecycleCarrier | null | undefined): ProjectLifecycleState {
  return normalizeProjectLifecycle(project?.lifecycle);
}

export function isFrozenProject(project: LifecycleCarrier | null | undefined): boolean {
  return lifecycleOf(project) === 'frozen';
}

export function isClosedProject(project: LifecycleCarrier | null | undefined): boolean {
  return lifecycleOf(project) === 'closed';
}

/** Is the project's own status a finished one? Descriptive axis, not authority. */
export function isTerminalProjectStatus(status: string | null | undefined): boolean {
  const value = String(status ?? '')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_');
  return TERMINAL_PROJECT_STATUSES.includes(value);
}

/** The lifecycle axis alone — `true` for a project Atlas has not been told to leave. */
export function isActiveLifecycle(project: LifecycleCarrier | null | undefined): boolean {
  return lifecycleOf(project) === 'active';
}

/**
 * Is this a project Atlas may manage at all?
 *
 * The single replacement for the six hand-rolled filters: Active lifecycle and a
 * non-terminal status. Everything that used to ask "is this a project to work
 * on" now asks this.
 */
export function isManageableProject(project: LifecycleCarrier | null | undefined): boolean {
  return isActiveLifecycle(project) && !isTerminalProjectStatus(project?.status);
}

/**
 * The same question over a list — the shape every caller actually wants.
 * Present because "filter the project list" was written out six times and each
 * copy was one string away from disagreeing.
 */
export function manageableProjects<T extends LifecycleCarrier>(projects: T[] | null | undefined): T[] {
  return (projects ?? []).filter(isManageableProject);
}

// ── The policy ───────────────────────────────────────────────────────────────

export interface ProjectAuthority {
  state: ProjectLifecycleState;
  /** Always true. Reading a frozen or closed project is legitimate. */
  canRead: boolean;
  /** May Atlas manage the project — observe it, act on it, advance its work. */
  canManage: boolean;
  /** May ambient analysis raise an actionable proposal against it? */
  canCreateProposal: boolean;
  /** May a frozen proposal be applied to it right now? */
  canApplyMutation: boolean;
  /** May a Mission execute or escalate against it? */
  canMissionExecute: boolean;
  /** Why not, in the user's language-neutral terms; `''` when nothing blocks. */
  reason: string;
}

/**
 * The one authority decision. Derives every permission from the same two facts,
 * which is the point: `canApplyMutation` cannot drift away from `canManage`
 * because neither is computed independently.
 */
export function projectAuthority(project: LifecycleCarrier | null | undefined): ProjectAuthority {
  const state = lifecycleOf(project);
  if (state === 'frozen') {
    return {
      state,
      canRead: true,
      canManage: false,
      canCreateProposal: false,
      canApplyMutation: false,
      canMissionExecute: false,
      reason: 'frozen',
    };
  }
  if (state === 'closed') {
    return {
      state,
      canRead: true,
      canManage: false,
      canCreateProposal: false,
      canApplyMutation: false,
      canMissionExecute: false,
      reason: 'closed',
    };
  }
  if (isTerminalProjectStatus(project?.status)) {
    // Active lifecycle, finished status: `archived`, `completed`, `cancelled`.
    // Readable and findable, never ambient-managed — the behaviour the six
    // hand-rolled filters already had, now with one owner.
    return {
      state,
      canRead: true,
      canManage: false,
      canCreateProposal: false,
      canApplyMutation: false,
      canMissionExecute: false,
      reason: 'finished',
    };
  }
  return {
    state,
    canRead: true,
    canManage: true,
    canCreateProposal: true,
    canApplyMutation: true,
    canMissionExecute: true,
    reason: '',
  };
}

// ── The refusal contract ─────────────────────────────────────────────────────

/**
 * The sentence a refused mutation returns.
 *
 * Ends with `Nothing was changed.` because that is a CONTRACT, not decoration:
 * `wasApplied()` reads it, and it is the only signal for handlers that predate
 * the `metadata.notApplied` flag. A new refusal branch without it is a write
 * that a later confirmation would narrate as done.
 *
 * Written deterministically in the app rather than left to the model: a PM
 * asking to close an RFI on a frozen project must be told the project is frozen,
 * every time, in the same words — not given whatever the 4B phrases that cycle.
 */
export function lifecycleRefusal(reason: string, projectName?: string): string {
  const named = projectName ? `"${projectName}"` : 'This project';
  switch (reason) {
    case 'frozen':
      return `${named} is frozen — Atlas does not manage it and cannot change project state. Reactivate the project first. Nothing was changed.`;
    case 'closed':
      return `${named} is closed — Atlas does not manage it and cannot change project state. Reopen the project first. Nothing was changed.`;
    case 'finished':
      return `${named} is finished (archived, completed or cancelled) — Atlas does not manage it and cannot change project state. Nothing was changed.`;
    default:
      return `${named} is not open for Atlas management. Nothing was changed.`;
  }
}

/**
 * Should a mutation against this project be refused?
 *
 * Returns `null` when it may proceed, so the call site reads
 * `if (block) return block;` — which is hard to write accidentally wrong,
 * unlike a boolean whose polarity a reader has to check every time.
 */
export function blockProjectMutation(
  project: LifecycleCarrier | null | undefined,
  projectName?: string,
): { refused: true; reason: string; content: string; metadata: { notApplied: true } } | null {
  const authority = projectAuthority(project);
  if (authority.canApplyMutation) return null;
  return {
    refused: true,
    reason: authority.reason,
    content: lifecycleRefusal(authority.reason, projectName),
    metadata: { notApplied: true },
  };
}

// ── Presentation ─────────────────────────────────────────────────────────────

/** i18n key for the lifecycle badge. Full `ns:key` form (the LOOKUP_MAP shape). */
export function lifecycleLabelKey(state: ProjectLifecycleState): string | null {
  switch (state) {
    case 'frozen':
      return 'project:lifecycleFrozen';
    case 'closed':
      return 'project:lifecycleClosed';
    case 'active':
    default:
      // Active is the ordinary state and is NOT badged on every card — a badge
      // that appears on everything carries no information.
      return null;
  }
}

/** Badge variant per state, matching the register badge vocabulary. */
export function lifecycleBadgeVariant(state: ProjectLifecycleState): 'default' | 'secondary' | 'outline' | 'destructive' {
  switch (state) {
    case 'frozen':
      return 'secondary';
    case 'closed':
      return 'outline';
    case 'active':
    default:
      return 'default';
  }
}

/**
 * The transition a user action performs. Named, so the UI and any future caller
 * agree on what "Reopen" means, and so the audit note is not free prose.
 */
export type ProjectLifecycleAction = 'freeze' | 'close' | 'reactivate' | 'reopen';

export function lifecycleActionTarget(action: ProjectLifecycleAction): ProjectLifecycleState {
  switch (action) {
    case 'freeze':
      return 'frozen';
    case 'close':
      return 'closed';
    case 'reactivate':
    case 'reopen':
      return 'active';
  }
}

/** `'project'` for the audit trail — which surface moved the state. */
export type LifecycleChangedBy = 'ui' | 'atlas' | 'migration' | string;
