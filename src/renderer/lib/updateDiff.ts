/**
 * An update that changes nothing is not an action.
 *
 * From the live Menningarhúsið action log: of 191 agent actions over ten weeks,
 * 156 were `update_task`, and the overwhelming majority re-asserted a status the
 * row already had — one task was "updated" fifteen times to `in-progress` while
 * it was already `in-progress`. Each one was written to the DB, logged as a
 * successful action, emitted a data-changed event (which then woke the loop
 * again), and reported to the user as though something had happened.
 *
 * `repeatGuard` stops the same action being *re-issued*. This stops a single
 * pointless write from counting as work in the first place, which is the more
 * fundamental version of the same problem: the condition that triggered the
 * action never changes, so the trigger never clears.
 *
 * Deliberately conservative. If a field cannot be compared confidently the write
 * is allowed through — a redundant write is cheap, a refused legitimate one is
 * a bug. It only reports a no-op when EVERY supplied field already matches.
 */

/** Fields that are derived from another field and must not count as a change. */
const DERIVED_FIELDS = new Set(['kanbanColumn', 'updatedAt', 'updated_at']);

/** Fields that are instructions rather than data, and are never a diff. */
const CONTROL_FIELDS = new Set(['id', 'targetName', 'projectId', '_projectName', '_noteTitle']);

function asComparable(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  if (Array.isArray(value)) {
    return value.map((v) => String(v).trim().toLowerCase()).sort().join('|');
  }

  if (typeof value === 'number') {
    // Timestamps and numbers alike — compare by value, not representation.
    return Number.isFinite(value) ? String(value) : null;
  }

  if (typeof value === 'boolean') return String(value);

  if (typeof value === 'string') {
    const s = value.trim();
    if (s === '') return '';
    // A date the caller passed as a string vs a stored epoch: compare as epoch
    // when both sides parse, so "2026-09-10" and 1789...000 are not a false diff.
    const asDate = Date.parse(s);
    if (!Number.isNaN(asDate) && /^\d{4}-\d{2}-\d{2}/.test(s)) return String(asDate);
    return s.toLowerCase();
  }

  // Objects: only equal if structurally identical. Cheap and conservative.
  try { return JSON.stringify(value); } catch { return null; }
}

export interface NoOpVerdict {
  /** True when every supplied field already holds the requested value. */
  isNoOp: boolean;
  /** Field names that would actually change. */
  changed: string[];
  /** Field names already at the requested value. */
  unchanged: string[];
  /** Message for the user, naming the row and what it already is. */
  message: string;
}

/**
 * Would this patch change anything on this row?
 *
 * @param current  the row as it exists now
 * @param patch    the fields the caller wants to write
 * @param label    the row's human name, for the message
 */
export function diffUpdate(
  current: Record<string, unknown> | null | undefined,
  patch: Record<string, unknown> | null | undefined,
  label = 'the record'
): NoOpVerdict {
  const changed: string[] = [];
  const unchanged: string[] = [];

  // No row to compare against — never claim a no-op we cannot prove.
  if (!current || !patch) {
    return { isNoOp: false, changed: [], unchanged: [], message: '' };
  }

  for (const [key, wanted] of Object.entries(patch)) {
    if (CONTROL_FIELDS.has(key) || DERIVED_FIELDS.has(key)) continue;
    if (wanted === undefined) continue;

    const a = asComparable(wanted);
    const b = asComparable(current[key]);

    // Either side incomparable → treat as a change, so the write proceeds.
    if (a === null || b === null) {
      if (a !== b) changed.push(key);
      else unchanged.push(key);
      continue;
    }

    if (a === b) unchanged.push(key);
    else changed.push(key);
  }

  // Nothing comparable was supplied — not a provable no-op.
  if (changed.length === 0 && unchanged.length === 0) {
    return { isNoOp: false, changed, unchanged, message: '' };
  }

  const isNoOp = changed.length === 0;
  const detail = unchanged
    .slice(0, 4)
    .map((k) => `${k} is already ${describe(current[k])}`)
    .join(', ');

  return {
    isNoOp,
    changed,
    unchanged,
    message: isNoOp
      ? `"${label}" is already in that state — ${detail}. Nothing was changed.`
      : '',
  };
}

function describe(v: unknown): string {
  if (v === null || v === undefined || v === '') return 'empty';
  if (Array.isArray(v)) return v.length ? `[${v.join(', ')}]` : 'empty';
  return `"${String(v)}"`;
}
