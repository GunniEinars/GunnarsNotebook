/**
 * What "urgent" and "resolved" mean for an email — the fourth register to need
 * its own predicate, and the first one where the drift actually crashed a page.
 *
 * `taskStatus.ts`, `riskStatus.ts`, `rfiStatus.ts` and `registerStatus.ts` each
 * fixed a register whose vocabulary lived in a `.tsx` file. The Email Register
 * was missed by all four sweeps, because its vocabulary lives in
 * `components/email/types.ts` — a `lib`-shaped module in a component folder, so
 * it *looked* like it already had a home. It did not have the thing that
 * matters: a normaliser, and a schema that derives from it.
 *
 * What that cost, on the live database:
 *
 *   `update_email.status` had **no enum at all**. Its description advertised
 *   `"handled"`, `"archived"` and `"pending"` — three values the register has
 *   never been able to render, and none of them in `EmailStatus`.
 *
 *   `log_email`/`update_email` passed `urgency` through as
 *   `String(args.urgency ?? 'routine')` with no check, while every other
 *   register update resolves its status and refuses an unknown one.
 *
 *   `EmailCard` then did `URGENCY_CONFIG[email.urgency].icon` — an unguarded
 *   map lookup. One row logged with `urgency: "medium"` (the high/medium/low
 *   vocabulary the api_server and the models both reach for) made that
 *   `undefined.icon`, and **the whole /emails page went to the error boundary**:
 *   `Cannot read properties of undefined (reading 'icon')`. Not one broken card
 *   — the entire register, including the 17 rows that were fine.
 *
 * So: the vocabulary and the normaliser live here, `toolSchemas.ts` derives its
 * enums from them, the executor refuses an unknown value on a write, and the
 * render path resolves defensively so a row already on disk can still be seen
 * and corrected. Writes are strict; reads never crash.
 */

// ── Urgency ──────────────────────────────────────────────────────────────────
export const EMAIL_URGENCIES = ['routine', 'action_required', 'urgent'] as const;
export type EmailUrgencyValue = (typeof EMAIL_URGENCIES)[number];

// ── Status ───────────────────────────────────────────────────────────────────
export const EMAIL_STATUSES = ['new', 'noted', 'action_pending', 'resolved'] as const;
export type EmailStatusValue = (typeof EMAIL_STATUSES)[number];

/**
 * Resolve a loose value onto a vocabulary, or return `null`.
 *
 * Same contract as `registerStatus.resolveStatus`: **it must not fall back to a
 * default.** Coercing an unrecognised word onto the first entry would silently
 * downgrade a live row — an `urgent` email quietly back to `routine` because a
 * model produced a word we did not recognise.
 */
function resolve<T extends readonly string[]>(
  raw: string | null | undefined,
  vocabulary: T,
  aliases: Record<string, T[number]>
): T[number] | null {
  const s = (raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!s) return null;
  const exact = vocabulary.find((v) => v.toLowerCase() === s);
  if (exact) return exact;
  return aliases[s] ?? null;
}

/**
 * `high`/`medium`/`low` is the alias set that matters. It is what
 * `api_server.rs` uses for its own flags, what the Outlook importer's prose
 * suggests, and what a model reaches for by default when asked how urgent
 * something is — `medium` is the exact value that crashed the register.
 */
export function normalizeEmailUrgency(raw: string | null | undefined): EmailUrgencyValue | null {
  return resolve(raw, EMAIL_URGENCIES, {
    high: 'urgent',
    critical: 'urgent',
    immediate: 'urgent',
    medium: 'action_required',
    normal: 'action_required',
    action: 'action_required',
    action_needed: 'action_required',
    needs_action: 'action_required',
    low: 'routine',
    fyi: 'routine',
    informational: 'routine',
    info: 'routine',
  });
}

/**
 * The aliases here are the words the OLD `update_email` schema advertised
 * (`handled`, `archived`, `pending`) plus the ones a model reaches for
 * unprompted. Rows may already carry any of them.
 */
export function normalizeEmailStatus(raw: string | null | undefined): EmailStatusValue | null {
  return resolve(raw, EMAIL_STATUSES, {
    handled: 'resolved',
    done: 'resolved',
    closed: 'resolved',
    complete: 'resolved',
    completed: 'resolved',
    archived: 'resolved',
    actioned: 'resolved',
    pending: 'action_pending',
    in_progress: 'action_pending',
    awaiting: 'action_pending',
    open: 'new',
    unread: 'new',
    read: 'noted',
    acknowledged: 'noted',
    seen: 'noted',
  });
}

/**
 * The value to RENDER for a row that is already on disk.
 *
 * Deliberately different from the normalisers above: this one always returns
 * something, because a row with a status nobody recognises must still be
 * visible — a register that hides the row it cannot classify is how a defect
 * becomes invisible, and crashing on it takes the other 17 rows down too.
 * Unrecognised urgency displays as `routine` and unrecognised status as `new`,
 * both of which read as "not triaged" rather than asserting anything false.
 */
export function displayEmailUrgency(raw: string | null | undefined): EmailUrgencyValue {
  return normalizeEmailUrgency(raw) ?? 'routine';
}

export function displayEmailStatus(raw: string | null | undefined): EmailStatusValue {
  return normalizeEmailStatus(raw) ?? 'new';
}

// ── Predicates ───────────────────────────────────────────────────────────────
/** Needs a human to do something — the count that drives urgency and chasing. */
export function isActionableEmail(raw: string | null | undefined): boolean {
  const u = displayEmailUrgency(raw);
  return u === 'action_required' || u === 'urgent';
}

export function isUrgentEmail(raw: string | null | undefined): boolean {
  return displayEmailUrgency(raw) === 'urgent';
}

/** Closed out. Everything else — including an unrecognised value — is still live. */
export function isResolvedEmail(raw: string | null | undefined): boolean {
  return displayEmailStatus(raw) === 'resolved';
}

/** Still awaiting attention: newly arrived or explicitly parked as pending. */
export function isPendingEmail(raw: string | null | undefined): boolean {
  const s = displayEmailStatus(raw);
  return s === 'new' || s === 'action_pending';
}
