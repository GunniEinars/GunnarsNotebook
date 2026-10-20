/**
 * Strict target resolution for UPDATE operations.
 *
 * The update handlers used to end with:
 *
 *   // Use the most recently updated task as a reasonable default
 *   taskId = sortedTasks[0].id;
 *
 * It is not a reasonable default. Asked to update sixteen tasks by title with no
 * ids, the executor wrote all sixteen updates to whichever row happened to be
 * most recently touched — and after the first write, that was the row it had
 * just written. One task got renamed and re-dated sixteen times, fifteen were
 * never touched, and every single call reported success under the name the model
 * had asked for. The user saw "nothing changed"; the truth was worse.
 *
 * Reading the wrong row shows you the wrong answer. Writing the wrong row
 * destroys the right one. So for writes: resolve positively, or refuse and say
 * why. Never guess.
 *
 * Every refusal message ends the sentence "Nothing was changed." That is a
 * CONTRACT, not decoration: wasApplied() in toolOutcome.ts reads it to keep a
 * refused write from being announced as a success in chat and logged as one in
 * the autonomous action log. Keep it on any refusal added here.
 *
 * Pure by design — no IPC — so the matching rules are unit-testable.
 */

export interface Named {
  id: string;
  [key: string]: unknown;
}

export type TargetResolution<T> =
  | { kind: 'resolved'; entity: T; matchedOn: 'id' | 'exact' | 'partial' }
  | { kind: 'ambiguous'; candidates: T[]; message: string }
  | { kind: 'not-found'; message: string };

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

/**
 * Deliberately a plain boolean, not a `value is string` type predicate: callers
 * branch on it with values already known to be strings, and a predicate would
 * narrow the else-branch to `never`.
 */
export function looksLikeUuid(value: unknown): boolean {
  return typeof value === 'string' && UUID.test(value.trim());
}

function normalise(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Dash variants a user or a model routinely substitutes when repeating a
 * name back (hyphen-minus, non-breaking hyphen, figure dash, en dash, em
 * dash, horizontal bar) — canonicalised to a plain hyphen. PROJECT matching
 * only (`resolveWriteTarget`'s `mode: 'project'`); row-level titles are out
 * of scope for FINAL_READINESS_AUDIT.md's F-1a.
 */
function canonicaliseDashes(value: string): string {
  return value.replace(/[‐-―]/g, '-');
}

/**
 * PROJECT identity only: fold the Latin/Icelandic letters a user routinely
 * types in ASCII. Reported live — "G9 - Olgerdin" (no accents, as typed in a
 * chat message) did not match the stored "G9 - Ölgerðin", the read handler
 * passed the unresolved name through as a `projectId`, and Atlas answered that
 * a 34-task project had no open tasks.
 *
 * Deliberately NOT applied to row-level titles or contact names: "Jón" and
 * "jon" are different people until proven otherwise (teamRollup.ts's rule).
 * Project names are the one place where the ASCII spelling is the same project
 * by construction, and an ambiguity still refuses rather than guesses.
 */
function foldProjectAccents(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ð/g, 'd')
    .replace(/þ/g, 'th')
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'o');
}

/**
 * Cap the candidate list. This message is read by a model, not just a human, so
 * the cap has to clear a realistic register: at 8, a twelve-task re-baseline saw
 * eight ids and INVENTED UUIDs for the other four. Completeness beats brevity.
 */
const MAX_LISTED = 25;

/**
 * A model that guesses one id usually guesses six, in one parallel batch. Six
 * refusals × 25 candidates rendered the same wall of ids six times over — the
 * real reason gets lost, and on a local model it eats the whole budget. So the
 * full list is printed once per burst and later refusals point back at it.
 */
const LIST_REPEAT_WINDOW_MS = 30_000;
let lastListedAt = 0;
let lastListedSignature = '';

/** Test hook — the burst window is time-based and must be resettable. */
export function __resetCandidateListing(): void {
  lastListedAt = 0;
  lastListedSignature = '';
}

function describe<T extends Named>(items: T[], labelOf: (item: T) => string): string {
  const signature = `${items.length}:${items[0]?.id ?? ''}:${items[items.length - 1]?.id ?? ''}`;
  const now = Date.now();

  // Same candidate set, seconds after the last one — the model is mid-batch and
  // has already been shown these. Repeating them teaches it nothing.
  if (signature === lastListedSignature && now - lastListedAt < LIST_REPEAT_WINDOW_MS) {
    return `  (the same ${items.length} candidates listed above — reuse an id from that list, or call the matching list_* tool. Do NOT guess an id.)`;
  }
  lastListedSignature = signature;
  lastListedAt = now;

  const shown = items
    .slice(0, MAX_LISTED)
    .map((item) => `  - "${labelOf(item)}" (id: ${item.id})`)
    .join('\n');
  // Never let a truncated list read as the whole set — that is the shape that
  // invites a fabricated id for whatever was cut off.
  const rest =
    items.length > MAX_LISTED
      ? `\n  …and ${items.length - MAX_LISTED} more — list them to get the remaining ids. Do NOT guess an id.`
      : '';
  return `${shown}${rest}`;
}

/**
 * Find exactly one entity to write to.
 *
 * @param items      the candidate set, already scoped (e.g. to one project)
 * @param reference  an id, or a name/title to match
 * @param labelOf    how to read an entity's display name
 * @param entityLabel word used in messages, e.g. "task"
 * @param mode       `'project'` tightens matching for FINAL_READINESS_AUDIT.md's
 *   F-1a — round 2 of the same defect class, this time a punctuation/wording
 *   variant of a longer project's name resolving uniquely to a SHORTER
 *   project, and (as a special case of the same direction) a blank-named
 *   project silently absorbing every reference that matched nothing else:
 *
 *     - dash variants canonicalise before comparison (both tiers), so
 *       "Hverfisgata 12 – viðbygging" (en dash) is an EXACT match for the
 *       stored "Hverfisgata 12 - viðbygging" (hyphen) rather than falling
 *       through to the partial tier at all.
 *     - the partial tier accepts only "the STORED name contains the
 *       reference", never the reverse. Reversing it is how the live
 *       reproduction happened even with the round-1 exact/ambiguity fix in
 *       place: "Hverfisgata 12 – viðbygging" (en dash) does not exact-match
 *       the stored "Hverfisgata 12 - viðbygging" (hyphen), so it fell to the
 *       old bidirectional partial tier, where the REFERENCE contains the
 *       shorter project's stored name "Hverfisgata 12" — a unique match to
 *       the WRONG, shorter project. The same reverse direction is also why a
 *       blank stored name used to match every reference: every string
 *       contains the empty string.
 *     - a stored name that normalises to empty never participates. It isn't
 *       a wildcard.
 *
 *   Row-level callers (RFI/task/risk/... titles) are deliberately unaffected
 *   — a title being a substring of what the model typed, or vice versa, is a
 *   separate, already-relied-upon behaviour this audit did not touch.
 */
export function resolveWriteTarget<T extends Named>(
  items: T[],
  reference: string | undefined,
  labelOf: (item: T) => string,
  entityLabel: string,
  mode?: 'project'
): TargetResolution<T> {
  if (!items || items.length === 0) {
    return { kind: 'not-found', message: `There are no ${entityLabel}s to update. Nothing was changed.` };
  }

  const ref = (reference ?? '').trim();
  if (!ref) {
    return {
      kind: 'not-found',
      message:
        `I need to know which ${entityLabel} to update. ` +
        `Give me its id or its exact name — list them first if you are unsure. ` +
        `Nothing was changed.`,
    };
  }

  // 1. An id is unambiguous. A supplied id that does not exist is an error, not
  //    an invitation to search by name — the caller believed it was valid.
  if (looksLikeUuid(ref)) {
    const byId = items.find((item) => item.id === ref);
    if (byId) return { kind: 'resolved', entity: byId, matchedOn: 'id' };
    return {
      kind: 'not-found',
      message:
        `No ${entityLabel} with id ${ref} exists here. It may have been deleted, or belong to another project. ` +
        `Nothing was changed.`,
    };
  }

  const label = (value: string): string => {
    const normalised = normalise(mode === 'project' ? canonicaliseDashes(value) : value);
    return mode === 'project' ? foldProjectAccents(normalised) : normalised;
  };
  const needle = label(ref);

  // In project mode a blank stored name must never be a candidate at all —
  // see the function doc. Excluded up front so neither tier below has to
  // reason about it independently.
  const pool = mode === 'project' ? items.filter((item) => label(labelOf(item)) !== '') : items;

  // 2. Exact name match (dash-canonicalised in project mode).
  const exact = pool.filter((item) => label(labelOf(item)) === needle);
  if (exact.length === 1) return { kind: 'resolved', entity: exact[0], matchedOn: 'exact' };
  if (exact.length > 1) {
    return {
      kind: 'ambiguous',
      candidates: exact,
      message:
        `${exact.length} ${entityLabel}s are called "${ref}". Nothing was changed. Tell me which id:\n` +
        describe(exact, labelOf),
    };
  }

  // 3. Substring match. Row-level callers keep both directions — models
  //    abbreviate, and titles get prefixed, so one hit either way is good
  //    enough. Project mode accepts only "the stored name contains the
  //    reference" — see the function doc for why the reverse direction is
  //    the F-1a defect.
  //
  //    FINAL_READINESS_AUDIT.md F-25: a punctuation-only reference ("-", " – ")
  //    has no meaningful content, yet it is a substring of any project whose
  //    name happens to contain a dash — native reproduction: `_projectName: "-"`
  //    uniquely "matched" (and created a task in) the one project with a dash
  //    in its name. A project reference needs at least one letter or digit to
  //    participate in a PARTIAL match. Exact matching is unaffected — a
  //    project genuinely named "-" can still be found by typing exactly "-".
  const hasMeaningfulContent = /[\p{L}\p{N}]/u.test(needle);
  const partial = pool.filter((item) => {
    if (mode === 'project' && !hasMeaningfulContent) return false;
    const hay = label(labelOf(item));
    return mode === 'project' ? hay.includes(needle) : hay.includes(needle) || needle.includes(hay);
  });
  if (partial.length === 1) return { kind: 'resolved', entity: partial[0], matchedOn: 'partial' };
  if (partial.length > 1) {
    return {
      kind: 'ambiguous',
      candidates: partial,
      message:
        `"${ref}" matches ${partial.length} ${entityLabel}s. Nothing was changed. Tell me which id:\n` +
        describe(partial, labelOf),
    };
  }

  return {
    kind: 'not-found',
    message:
      `No ${entityLabel} matching "${ref}". Available:\n${describe(pool, labelOf)}\n` +
      `Nothing was changed.`,
  };
}

/**
 * Pick the reference an update call intended, in priority order.
 *
 * `title` is the subtle one. When a call carries an id, `title` is a NEW title to
 * write. When it carries no id, `title` is how the caller named the row it wants
 * — and applying it as a rename (which is what used to happen) corrupts whatever
 * row was guessed. Callers must therefore drop `title` from the update payload
 * when this returns `usedTitleAsLookup`.
 */
export function pickUpdateReference(args: {
  id?: unknown;
  targetName?: unknown;
  title?: unknown;
  name?: unknown;
}): { reference?: string; usedTitleAsLookup: boolean } {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

  const id = str(args.id);
  if (id) return { reference: id, usedTitleAsLookup: false };

  const explicit = str(args.targetName);
  if (explicit) return { reference: explicit, usedTitleAsLookup: false };

  const title = str(args.title) ?? str(args.name);
  if (title) return { reference: title, usedTitleAsLookup: true };

  return { usedTitleAsLookup: false };
}
