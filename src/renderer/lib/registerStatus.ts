/**
 * Status vocabularies for the registers that had no `lib` home.
 *
 * The RFI investigation turned up the same fracture on three more registers,
 * and the pattern behind it is exact: **the registers whose vocabulary lived in
 * a `lib` const were correct, and the ones whose vocabulary lived only in a page
 * file had drifted.** Coordination (`INTERFACE_STATUSES`, `MILESTONE_STATUSES`)
 * and procurement (`PACKAGE_STATUSES`, `BIDDER_STATUSES`) match `toolSchemas`
 * exactly, because the schema could import the array. Transmittal, submittal and
 * change order declared theirs as a TypeScript union inside a `.tsx` page, which
 * `toolSchemas.ts` cannot import without pulling React into the tool layer — so
 * the list was retyped by hand, and hand-retyped lists drift:
 *
 *   Transmittal     UI has `superseded` and `cancelled`; the schema offered
 *                   neither, so Atlas could not supersede or cancel one.
 *   Submittal       UI renders `revise_resubmit`; the schema advertised
 *                   `resubmit` — a value the register cannot render, so a
 *                   submittal Atlas set that way fell out of every filter tab.
 *   Change order    UI renders `withdrawn`; the schema advertised `cancelled`.
 *                   Same two failures at once: one unreachable, one unrenderable.
 *
 * None of these is a type error. Both sides are `string` at the IPC boundary, so
 * `tsc` sees nothing and the register simply shows a grey chip with a raw value
 * in it — or, worse, a filter counts zero. That is the `rfiStatus.ts` bug in
 * three more places.
 *
 * So the vocabulary lives here, the pages import it, and `toolSchemas.ts`
 * imports it. There is no second copy to drift. `registerStatusParity.test.ts`
 * asserts the schema equals the vocabulary for every register that has one.
 */

// ── Transmittals ─────────────────────────────────────────────────────────────
import { isPastDeadline } from './dateOnly';

export const TRANSMITTAL_STATUSES = [
  'draft',
  'sent',
  'under_review',
  'approved',
  'rejected',
  'superseded',
  'cancelled',
] as const;
export type TransmittalStatus = (typeof TRANSMITTAL_STATUSES)[number];

// ── Submittals ───────────────────────────────────────────────────────────────
export const SUBMITTAL_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'approved',
  'approved_as_noted',
  'rejected',
  // NOT `resubmit`. The register renders `revise_resubmit`, which is also the
  // wording on the ÍST 35 submittal form.
  'revise_resubmit',
] as const;
export type SubmittalStatus = (typeof SUBMITTAL_STATUSES)[number];

/**
 * Nothing further is owed on this submittal.
 *
 * Derived from SUBMITTAL_STATUSES rather than typed out, because the typed-out
 * version is what this module exists to stop: six separate copies of
 * `['approved','approved_as_noted','rejected']` were live across the
 * observation layer, the hand-over PDF, the PM briefing, the project brief and
 * the register page itself.
 */
export const SUBMITTAL_TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  'approved',
  'approved_as_noted',
  'rejected',
]);

export function isOpenSubmittal(s: { status?: string | null } | null | undefined): boolean {
  // Unknown counts as OPEN — losing a submittal off the register is worse than
  // showing one too many. Same asymmetry as tasks, risks and RFIs.
  return !SUBMITTAL_TERMINAL_STATUSES.has((s?.status ?? '').trim().toLowerCase());
}

export function isOverdueSubmittal(
  s: { status?: string | null; dueDate?: number | null } | null | undefined,
  now: number = Date.now()
): boolean {
  if (!isOpenSubmittal(s)) return false;
  const due = s?.dueDate;
  return typeof due === 'number' && due > 0 && isPastDeadline(due, now);
}

/**
 * Nothing further is owed on this deliverable.
 *
 * **This set had a value in it that does not exist.** Four places hand-rolled it
 * as `['issued','approved','cancelled']` — but `DELIVERABLE_STATUSES` has no
 * `issued`; the terminal state is `delivered`. So the dead entry did nothing
 * and the real one was missing, which meant every DELIVERED deliverable counted
 * as open and overdue: in the loop's urgency score, in the hand-over PDF handed
 * to the incoming PM, and in `intentRunner`'s `deliverable_not_issued`
 * condition — where it meant a reminder for finished work that could never
 * expire.
 *
 * `registerStatusParity.test.ts` now asserts every value here is a real member
 * of its vocabulary, which is what would have caught it.
 */
export const DELIVERABLE_TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  'delivered',
  'approved',
  'cancelled',
]);

export function isOpenDeliverable(d: { status?: string | null } | null | undefined): boolean {
  return !DELIVERABLE_TERMINAL_STATUSES.has((d?.status ?? '').trim().toLowerCase());
}

export function isOverdueDeliverable(
  d: { status?: string | null; plannedDue?: number | null } | null | undefined,
  now: number = Date.now()
): boolean {
  if (!isOpenDeliverable(d)) return false;
  const due = d?.plannedDue;
  return typeof due === 'number' && due > 0 && isPastDeadline(due, now);
}

// ── Change orders ────────────────────────────────────────────────────────────
export const CHANGE_ORDER_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'approved',
  'rejected',
  // NOT `cancelled`. A change order is *withdrawn* by the party that raised it;
  // the register has never had a `cancelled` state.
  'withdrawn',
] as const;
export type ChangeOrderStatus = (typeof CHANGE_ORDER_STATUSES)[number];

/**
 * A change order that somebody still owes a decision on.
 *
 * `approved`, `rejected` and `withdrawn` are settled — the commercial question
 * is closed and the row is a record. The other three are live money waiting on
 * an answer, which is what makes `dateRequired` meaningful: a CO past its
 * required date in one of these states is an unanswered cost exposure, and a CO
 * past it in a settled state is just history.
 *
 * This lives here for the same reason `isOpenRisk` lives in `riskStatus.ts`:
 * the moment a second caller needs "is this one still live?" the two copies
 * start to drift. Ask the module, never the string.
 */
export const CHANGE_ORDER_DECIDED_STATUSES: ReadonlySet<string> = new Set([
  'approved',
  'rejected',
  'withdrawn',
]);

export function isPendingChangeOrder(co: { status?: string | null } | null | undefined): boolean {
  const s = (co?.status ?? '').trim().toLowerCase();
  // An unknown status counts as PENDING — the same asymmetry tasks, risks and
  // RFIs settle on. Losing a live cost exposure off the register is worse than
  // showing one that turns out to be settled.
  return !CHANGE_ORDER_DECIDED_STATUSES.has(s);
}

/**
 * Resolve a loose value onto a vocabulary, or return `null` if it is not
 * recognisable.
 *
 * **It must not fall back.** An earlier version mapped anything unknown onto the
 * vocabulary's first entry, which reads as safe and is not: applying it to an
 * *update* would silently rewrite a live row — a `sent` transmittal quietly back
 * to `draft`, an `approved` change order back to the start. Downgrading a real
 * row because a model produced a word we did not recognise is worse than the
 * drift this module exists to fix.
 *
 * So an unknown value is refused, and the caller tells the model which statuses
 * exist. That is the same contract `targetResolution.ts` uses for rows: resolve
 * it exactly, or change nothing and say so.
 */
export function resolveStatus<T extends readonly string[]>(
  raw: string | null | undefined,
  vocabulary: T,
  aliases: Record<string, T[number]> = {}
): T[number] | null {
  const s = (raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!s) return null;
  const exact = vocabulary.find((v) => v.toLowerCase() === s);
  if (exact) return exact;
  // Aliases may be keyed either way — `in review` or `in_review`. A vocabulary
  // module writing its own table should not have to guess which form this
  // function prefers, and the two spellings must not resolve differently.
  return aliases[s] ?? aliases[s.replace(/_+/g, ' ')] ?? null;
}

export function normalizeTransmittalStatus(raw: string | null | undefined): TransmittalStatus | null {
  return resolveStatus(raw, TRANSMITTAL_STATUSES, {
    issued: 'sent',
    submitted: 'sent',
    open: 'sent',
    in_review: 'under_review',
    review: 'under_review',
    accepted: 'approved',
    void: 'cancelled',
    replaced: 'superseded',
  });
}

export function normalizeSubmittalStatus(raw: string | null | undefined): SubmittalStatus | null {
  return resolveStatus(raw, SUBMITTAL_STATUSES, {
    // The value the schema used to advertise. Rows may carry it.
    resubmit: 'revise_resubmit',
    revise: 'revise_resubmit',
    resubmitted: 'revise_resubmit',
    sent: 'submitted',
    open: 'submitted',
    in_review: 'under_review',
    review: 'under_review',
    approved_with_comments: 'approved_as_noted',
  });
}

export function normalizeChangeOrderStatus(raw: string | null | undefined): ChangeOrderStatus | null {
  return resolveStatus(raw, CHANGE_ORDER_STATUSES, {
    // The value the schema used to advertise. Rows may carry it.
    cancelled: 'withdrawn',
    canceled: 'withdrawn',
    retracted: 'withdrawn',
    sent: 'submitted',
    open: 'submitted',
    in_review: 'under_review',
    review: 'under_review',
    accepted: 'approved',
  });
}

// ── Projects ─────────────────────────────────────────────────────────────────
/**
 * `on_hold` with an UNDERSCORE is the truth on disk.
 *
 * The project edit dialog wrote `on-hold` while the tool schemas wrote
 * `on_hold`, so `run_migrations` ends with an unconditional
 * `UPDATE projects SET status='on_hold' WHERE status='on-hold'` that runs on
 * every boot. The database therefore always converges on the underscore form,
 * and `ProjectStatus` in `shared/types` declaring only `'on-hold'` was a type
 * that described a value no stored row keeps for long.
 *
 * Both spellings render (`ProjectCard` and `ProjectDetail` map each), so this
 * was never visible — but the tool schema also omitted `archived` and
 * `cancelled`, which meant Atlas could not shelve or cancel a project at all.
 */
export const PROJECT_STATUSES = [
  'planning',
  'active',
  'on_hold',
  'completed',
  'archived',
  'cancelled',
] as const;
export type ProjectStatusValue = (typeof PROJECT_STATUSES)[number];

export function normalizeProjectStatus(raw: string | null | undefined): ProjectStatusValue | null {
  return resolveStatus(raw, PROJECT_STATUSES, {
    // matchStatus already folds - and space to _, so this key is reached
    // as `on_hold` and matches exactly; kept for readability of intent.
    on_hold: 'on_hold',
    hold: 'on_hold',
    paused: 'on_hold',
    shelved: 'archived',
    done: 'completed',
    complete: 'completed',
    finished: 'completed',
    live: 'active',
    ongoing: 'active',
  });
}

/**
 * PRIORITIES — the same lesson as statuses, one rank up.
 *
 * The tool schema advertised `urgent` for RFIs and deliverables while every UI
 * renders `critical`, so an Atlas-created RFI landed in a priority its own
 * register could not label or filter (and the task schema omitted `critical`,
 * which the task dialog has always offered). A vocabulary belongs beside the
 * register's own values; these are the values each surface can actually render.
 */
export const TASK_PRIORITIES = ['urgent', 'critical', 'high', 'medium', 'low'] as const;
export const RFI_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export const DELIVERABLE_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
