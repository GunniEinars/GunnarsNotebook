/**
 * What this TURN is allowed to change — derived from the user's own message and
 * the app's own project preflight, never from the model's output.
 *
 * Two live defects, one missing concept. Both are the same shape: the model was
 * offered a project-scoped write on a turn where the app already knew the write
 * had no legitimate target or had not been asked for.
 *
 *   1. The message named two real projects, `preflightProject` returned
 *      `ambiguous`, the prompt told the model to ask which one — and the model
 *      called `create_task` with no project on it. The call carried no project
 *      reference, so the active route became the scope and a spurious task
 *      landed in the project the user was merely looking at. R-1 already
 *      threads that `ProjectScopeState` into every tool call; nothing vetoed
 *      the write with it.
 *
 *   2. Asked to REVIEW deadlines or RFI impact, the model sometimes logged an
 *      unrequested `create_risk` and skipped the requested analysis entirely.
 *      "Review these records" is not "mutate the project".
 *
 * The invariant, stated once:
 *
 *   > A read/review/analysis turn is non-mutating unless the user's message
 *   > itself asks for a change.
 *
 * Deliberately NOT a new policy engine. `ProjectScopeState` was already the
 * turn's message-derived scope, `checkScopeBlocksWrite` was already its refusal,
 * `isWriteOperationName` was already the write predicate, and `REGISTERS` was
 * already the register vocabulary. This module adds only the missing half:
 * which of those writes are PROJECT-scoped, and whether this turn may do them.
 *
 * Pure: no IPC, no store reads.
 */

import { toolGroupKey } from '../toolCatalog';
import { isWriteOperationName } from '../writePredicate';
import { REGISTERS, isReviewOnlyTurn, type RegisterId, type TurnIntent } from './intent';

/**
 * Registers whose rows always belong to exactly one project.
 *
 * Derived, not hand-listed: `REGISTERS` owns the register→group-key vocabulary
 * (`toolGroupKey` groups a tool the same way `toolCatalog` does), so adding a
 * tool to a register puts it under this rule with no second edit.
 *
 * Deliberately EXCLUDED, because a row here is not a project's row:
 * `contact` (rows carry a `projects` array and may be portfolio-wide),
 * `notebook` (a knowledge base, not a register row), `reminder` and `link`
 * (schedule intents and graph edges). Blocking those on a review turn would be
 * over-reach with no defect behind it.
 *
 * 3.80 — `project` is INCLUDED now. It was excluded because `update_project`
 * was said to be "already gated by its own unconditional `checkScopeBlocksWrite`"
 * — but that check is SCOPE-only, so the project container bypassed the
 * lifecycle gate, the review-turn veto and the tool subset entirely: a
 * frozen/closed/unknown project's name, status, description or the project
 * itself could still be changed or deleted by Atlas. The lifecycle half of that
 * write is checked on the RESOLVED project inside each handler
 * (`isProjectContainerWrite` below is excluded from the central lifecycle gate,
 * which runs before a name has become an id); the review-turn veto and the tool
 * subset are the central gate's job and now cover the container too.
 */
const PROJECT_SCOPED_REGISTERS: ReadonlySet<RegisterId> = new Set<RegisterId>([
  'project',
  'task',
  'calendar',
  'note',
  'rfi',
  'risk',
  'changeOrder',
  'submittal',
  'transmittal',
  'procurement',
  'coordination',
  'deliverable',
  'meeting',
  'email',
  'finance',
  'costEstimate',
  'photo',
  'schedule',
  // 3.69.0 — a durable work product is a project's row like any other: creating,
  // editing or publishing one is a project-scoped write, so a review turn is
  // refused it exactly like `create_rfi`.
  'artifact',
  // Delivery 6 — a Mission is project management: it monitors one canonical row
  // in ONE project. The register makes `create_mission` project-scoped, so a
  // project-bound authority injects/re-checks the binding and a review turn
  // cannot arm one.
  'mission',
  // Delivery 5 — an event watch reports a change on one row in ONE project.
  // Project-scoping makes `watch_for_event` refuse on a review-only turn and
  // re-checks the project the app established; a watch can never be armed
  // against another project by the model.
  'watch',
]);

/** Every group key that belongs to a project-scoped register. */
const PROJECT_SCOPED_GROUP_KEYS: ReadonlySet<string> = new Set(
  REGISTERS.filter((r) => PROJECT_SCOPED_REGISTERS.has(r.id)).flatMap((r) => r.groupKeys)
);

/**
 * Project-scoped writes whose NAME carries no write prefix, so
 * `isWriteOperationName` does not see them: `reschedule_project` moves task
 * dates across the dependency graph and is a write, and the schedule register
 * already claims its group key explicitly. `sync_calendar` creates Dagatal
 * events from Outlook and is a write by the same test — it is also refused on a
 * review-only turn, which is the correct answer for "show me my meetings".
 * Kept tiny and named, because the alternative — a hand-kept list of every
 * write — is the drift this repo keeps deleting.
 */
const PREFIXLESS_PROJECT_WRITES: ReadonlySet<string> = new Set(['reschedule_project', 'sync_calendar']);

/**
 * Writes whose register is deliberately NOT project-scoped (`notebook`, see
 * above) but whose EFFECT is still one project's document. `annotate_pdf`
 * produces a new document in a project-linked Notebook from a source that must
 * belong to that project, so a review-only turn must refuse it exactly like
 * `create_rfi`. Listing the tool name keeps the register rule (a knowledge base
 * is not a project row) intact.
 */
const PROJECT_SCOPED_TOOL_NAMES: ReadonlySet<string> = new Set([
  'annotate_pdf',
  'create_pdf',
  'merge_pdfs',
  'split_pdf',
  'rotate_pdf',
  'create_docx',
  'edit_docx',
  'export_docx_pdf',
  'create_xlsx',
  'edit_xlsx',
  'create_pptx',
  'edit_image',
]);

/**
 * Is this tool an effect on ONE project's rows?
 *
 * Both halves are required. Group membership alone is not enough: `list_tasks`
 * and `get_project_context` group with the task register but are reads, and
 * `toolGroupKey` strips a `list_` verb exactly like a `create_` one — so a
 * group-only test claimed every read too (caught by
 * `turnMutationPolicy.test.ts`, which asserts reads are never vetoed).
 *
 * `update_tasks` groups with `task` (the group key singularises a trailing `s`),
 * so the batch update is covered by the same rule as the single one — which is
 * the point of deriving it rather than listing tool names.
 */
export function isProjectScopedTool(name: string): boolean {
  if (!name) return false;
  if (!isWriteOperationName(name) && !PREFIXLESS_PROJECT_WRITES.has(name)) return false;
  if (PROJECT_SCOPED_TOOL_NAMES.has(name)) return true;
  return PROJECT_SCOPED_GROUP_KEYS.has(toolGroupKey(name));
}

/**
 * A write to the project CONTAINER itself, rather than to a row inside it.
 *
 * These are project-scoped for the review-turn veto and the tool subset, but
 * the lifecycle gate cannot run for them centrally: it resolves the target from
 * `args.projectId`, and these handlers address the project by `id`/`name`,
 * which is only turned into an id by their own `resolveWriteTarget`. The
 * handler therefore checks `blockMutationForProjectId` on the RESOLVED project
 * (see `toolExecutor`), and the central lifecycle gate skips them.
 */
const PROJECT_CONTAINER_WRITES: ReadonlySet<string> = new Set([
  'update_project',
  'update_project_profile',
  'delete_project',
]);

export function isProjectContainerWrite(name: string): boolean {
  return PROJECT_CONTAINER_WRITES.has(String(name ?? '').toLowerCase());
}

export interface TurnMutationPolicy {
  /** May this turn perform project-scoped writes at all? */
  projectWritesAllowed: boolean;
  /** Why not, when it may not. */
  /**
   * `review-turn`: the operator asked to review/analyse, not to change.
   * `untrusted-provenance`: the caller supplied only a concatenated prompt, so
   * no operator message exists to authorise a change.
   * `instruction-boundary`: the trusted message could not be reliably separated
   * into an instruction and pasted content, so its own boundary refused writes.
   * All three fail closed.
   */
  reason?: 'review-turn' | 'untrusted-provenance' | 'instruction-boundary';
  /** One truthful sentence for the refusal, naming what to do instead. */
  detail?: string;
}

/**
 * Derive the turn's permission from the user's message.
 *
 * `intent` is accepted so the caller's already-computed classification is
 * reused rather than re-derived, but the decision itself turns on
 * `hasExplicitWriteRequest` — which is intentionally broader than
 * `intent.verb === 'write'` (see that function) and is the only test that
 * distinguishes "review these registers" from "review and create a follow-up".
 */
/**
 * One message, used whether the refusal comes from the derived policy or from a
 * policy constructed without one — so a review turn can never produce a
 * contentless "Nothing was changed." with no explanation.
 */
export const REVIEW_TURN_DETAIL =
  'This was a read/review request and did not ask for a change, so no project data was written. ' +
  'Atlas can propose the change instead of making it — ask for it explicitly (for example ' +
  '"create a task …" or "log this as a risk") and it will be applied on the next turn. ' +
  'Nothing was changed.';

export function deriveTurnMutationPolicy(message: string, _intent: TurnIntent): TurnMutationPolicy {
  // DEFAULT ALLOW; refuse only when the message names a review.
  //
  // The inverse — deny whenever no write verb is present — was tried and the
  // full end-to-end suite broke on it: `RFI-ASH er enn í vinnslu` reports a
  // status change without an imperative, and it was refused along with
  // `AF-102 er í vinnslu` and `AF-102 samþykkt`. A rule that turns a legitimate
  // status update into "nothing was changed" is worse than the unsolicited
  // write it was meant to prevent, and this language pair reports state far
  // more often than it issues commands.
  if (!isReviewOnlyTurn(message)) return { projectWritesAllowed: true };
  return {
    projectWritesAllowed: false,
    reason: 'review-turn',
    detail: REVIEW_TURN_DETAIL,
  };
}

/** The refusal returned when a review-only turn nevertheless attempts a write. */
export function reviewTurnRefusal(policy: TurnMutationPolicy): string {
  return policy.detail ?? REVIEW_TURN_DETAIL;
}
