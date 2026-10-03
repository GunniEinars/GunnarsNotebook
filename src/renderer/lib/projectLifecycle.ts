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
 * An absent/empty lifecycle reads as **Active** (the column's NOT NULL default
 * and the v38 migration's own contract). An UNRECOGNISED value reads as
 * **unknown** and FAILS CLOSED — readable, badged, never managed — because this
 * is an authority boundary, not a display predicate (see `parseProjectLifecycle`
 * for why 3.66.1 reversed the original "unknown is Active" rule). An unknown
 * STATUS still reads as open, the `taskStatus.ts` asymmetry, because status is
 * descriptive and grants nothing on its own.
 *
 * READING IS NEVER GATED. A frozen or closed project stays fully readable — its
 * registers, its correspondence, its history — because "Atlas must not manage
 * it" is not "the PM may not ask about it". Only mutation, proposals and
 * Missions are refused.
 */

/** The three operational states. */
export const PROJECT_LIFECYCLE_STATES = ['active', 'frozen', 'closed'] as const;
export type ProjectLifecycleState = (typeof PROJECT_LIFECYCLE_STATES)[number];

/**
 * What reading the lifecycle column can produce.
 *
 * `unknown` is NOT a fourth state a project can be put into — the command
 * refuses anything outside the three (see `project_lifecycle_set`). It is the
 * outcome for a value that is present but unrecognised: a typo written straight
 * into the column, a value from a future vocabulary this build does not know,
 * or a hand-edited backup. It is read-only and unmanageable, never Active.
 */
export type ProjectLifecycleOutcome = ProjectLifecycleState | 'unknown';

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
 * ── FAIL-CLOSED, CORRECTED IN 3.66.1 ────────────────────────────────────────
 *
 * 3.66.0 mapped an unrecognised value to Active, reasoning by analogy with
 * `taskStatus.ts` ("losing a project off Atlas's board is worse than managing
 * one extra"). The analogy is wrong HERE, because this is not a display
 * predicate — it is an AUTHORITY boundary. An unknown value cannot be shown to
 * mean "the user authorised Atlas to manage this project", so it must not grant
 * that authority. A default that grants permission is the permissive direction,
 * and it is the one that can silently corrupt a contractual record.
 *
 * The fail-safe direction is therefore inverted for this module, deliberately:
 *
 *   • `null` / `undefined` / `''` → **active**. The column is NOT NULL with an
 *     `active` default and the v38 migration normalises empty values, so this is
 *     the migration's own contract for a legacy row — not a guess.
 *   • `frozen` / `closed` (any case, trimmed) → that state.
 *   • anything else, including a typo → **unknown**: readable, visible for
 *     recovery, and never managed.
 *
 * The asymmetry still protects the user: an unknown value renders a warning
 * badge and refuses Atlas's writes, so the project is never silently dropped
 * from the app — it is simply not TOUCHED until a human sets it.
 */
export function parseProjectLifecycle(raw: string | null | undefined): ProjectLifecycleState | null {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (value === 'active' || value === 'frozen' || value === 'closed') return value;
  return null;
}

export function lifecycleOf(project: LifecycleCarrier | null | undefined): ProjectLifecycleOutcome {
  const text = String(project?.lifecycle ?? '').trim();
  // Absent/empty is the schema's own default, not an unrecognised value.
  if (text === '') return 'active';
  return parseProjectLifecycle(text) ?? 'unknown';
}

/** The row holds a lifecycle value this build does not recognise. */
export function hasUnknownLifecycle(project: LifecycleCarrier | null | undefined): boolean {
  return lifecycleOf(project) === 'unknown';
}

/**
 * The diagnostic for an unrecognised value — what it was, and what it means.
 * `''` when the value is recognised, so a caller can use it as a guard.
 *
 * Written for the in-app log: a typo'd column is otherwise invisible (the
 * project simply stops being managed), and "Atlas silently stopped managing
 * Ölgerðin" is exactly the kind of failure that must be answerable.
 */
export function lifecycleDiagnostic(project: LifecycleCarrier | null | undefined, label?: string): string {
  if (!hasUnknownLifecycle(project)) return '';
  const named = label ? `"${label}"` : 'a project';
  return (
    `Unrecognised lifecycle value ${JSON.stringify(String(project?.lifecycle ?? ''))} on ${named} — ` +
    `Atlas will not manage it until it is set to active, frozen or closed.`
  );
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
  state: ProjectLifecycleOutcome;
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
  /**
   * True only for an unrecognised stored value. Kept apart from the three
   * states because the remedy differs: a human has to set the column, and the
   * surfaces say so.
   */
  unknownLifecycle: boolean;
}

/**
 * The one authority decision. Derives every permission from the same two facts,
 * which is the point: `canApplyMutation` cannot drift away from `canManage`
 * because neither is computed independently.
 *
 * UNKNOWN FAILS CLOSED — it is grouped with frozen/closed for every permission
 * and only differs in the reason, so a new permission added here cannot
 * accidentally be granted to an unrecognised state.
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
      unknownLifecycle: false,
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
      unknownLifecycle: false,
    };
  }
  if (state === 'unknown') {
    // The authority boundary. An unrecognised value never authorises anything.
    return {
      state,
      canRead: true,
      canManage: false,
      canCreateProposal: false,
      canApplyMutation: false,
      canMissionExecute: false,
      reason: 'unknown',
      unknownLifecycle: true,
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
      unknownLifecycle: false,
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
    unknownLifecycle: false,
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
    case 'unknown':
      // Not "it is frozen" — the value is unrecognised, and saying otherwise
      // would be inventing a state the user never set.
      return `${named} has an unrecognised project state, so Atlas does not manage it and cannot change anything. Set it to Active, Frozen or Closed on the project page, then ask again. Nothing was changed.`;
    default:
      return `${named} is not open for Atlas management. Nothing was changed.`;
  }
}

/**
 * The Stage-4 semantic code for each refusal reason, carried in the result
 * metadata so a surface can tell a frozen project from a closed one without
 * reading the sentence. The application owns the code; the model never sets it.
 */
const LIFECYCLE_OUTCOME_CODE: Record<string, string> = {
  frozen: 'PROJECT_FROZEN',
  closed: 'PROJECT_CLOSED',
  finished: 'PROJECT_FINISHED',
  unknown: 'PROJECT_UNKNOWN',
  unverified: 'PROJECT_UNREADABLE',
};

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
): { refused: true; reason: string; content: string; metadata: { notApplied: true; outcomeCode: string } } | null {
  const authority = projectAuthority(project);
  if (authority.canApplyMutation) return null;
  return {
    refused: true,
    reason: authority.reason,
    content: lifecycleRefusal(authority.reason, projectName),
    metadata: { notApplied: true, outcomeCode: LIFECYCLE_OUTCOME_CODE[authority.reason] ?? 'PROJECT_UNKNOWN' },
  };
}

/**
 * Why a proposal raised while the project was manageable may no longer apply.
 *
 * Written into the proposal's history when it expires, so it must be TRUE: an
 * unrecognised lifecycle used to be reported as "archived, completed or
 * cancelled", a state the user never set.
 */
export function lifecycleExpiryReason(reason: string): string {
  switch (reason) {
    case 'frozen':
      return 'the project was frozen after this was proposed';
    case 'closed':
      return 'the project was closed after this was proposed';
    case 'unknown':
      return "the project's lifecycle state is unrecognised, so Atlas may not change it";
    case 'finished':
      return 'the project was archived, completed or cancelled after this was proposed';
    default:
      return 'the project is not open for Atlas management';
  }
}

// ── Presentation ─────────────────────────────────────────────────────────────

/** i18n key for the lifecycle badge. Full `ns:key` form (the LOOKUP_MAP shape). */
export function lifecycleLabelKey(state: ProjectLifecycleOutcome): string | null {
  switch (state) {
    case 'frozen':
      return 'project:lifecycleFrozen';
    case 'closed':
      return 'project:lifecycleClosed';
    case 'unknown':
      // An unrecognised value MUST be visible: it is the only way a user finds
      // out why Atlas stopped managing a project.
      return 'project:lifecycleUnknown';
    case 'active':
    default:
      // Active is the ordinary state and is NOT badged on every card — a badge
      // that appears on everything carries no information.
      return null;
  }
}

/** Badge variant per state, matching the register badge vocabulary. */
export function lifecycleBadgeVariant(state: ProjectLifecycleOutcome): 'default' | 'secondary' | 'outline' | 'destructive' {
  switch (state) {
    case 'frozen':
      return 'secondary';
    case 'closed':
      return 'outline';
    case 'unknown':
      return 'destructive';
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
