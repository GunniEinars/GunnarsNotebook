/**
 * The ids Atlas has just seen, carried into the next turn.
 *
 * Conversation history stores only `user` and `assistant` prose — tool results
 * are never kept as messages. So a two-turn workflow loses everything the tools
 * returned:
 *
 *   Turn 1  "analyse the Ölgerðin tasks"  → list_tasks returns 65 rows with ids
 *   Turn 2  "yes, re-baseline them"        → the model sees only its own prose
 *
 * With no ids in context and a schema that asks for one, the model does the
 * worst possible thing: it invents an id scheme. Live transcript, twice —
 * `task_olgerdin_008`, then `Ölgerðin-1` … `Ölgerðin-6`. Every write refused
 * correctly and nothing happened, which is safe but useless.
 *
 * So the ids go where volatile facts already go: the `# Live context` tail of
 * the system prompt, rebuilt each turn and never cached. This is a *recall* aid,
 * not an authority — a write still resolves through `targetResolution.ts`, which
 * refuses anything it cannot match to exactly one row.
 *
 * Pure by design — no IPC, no store — so the budgeting rules are unit-testable.
 */

export type WorkingSetKind =
  | 'task'
  | 'project'
  | 'note'
  | 'event'
  | 'rfi'
  | 'risk'
  | 'change order'
  | 'submittal'
  | 'transmittal'
  | 'coordination interface'
  | 'procurement bidder'
  | 'deliverable'
  | 'contact'
  | 'cost estimate'
  | 'artifact';

export interface WorkingSetEntry {
  id: string;
  label: string;
}

/** Plural heading per kind — "tasks", "RFIs". */
const HEADING: Record<WorkingSetKind, string> = {
  task: 'Tasks',
  project: 'Projects',
  note: 'Notes',
  event: 'Events',
  rfi: 'RFIs',
  risk: 'Risks',
  'change order': 'Change orders',
  artifact: 'Artifacts',
  submittal: 'Submittals',
  transmittal: 'Transmittals',
  'coordination interface': 'Coordination interfaces',
  'procurement bidder': 'Bidders',
  deliverable: 'Deliverables',
  contact: 'Contacts',
  'cost estimate': 'Cost estimates',
};

/**
 * Only the most recent listing per kind survives. Older ones are noise: if Atlas
 * re-listed, the newer set is the one it is reasoning about.
 */
const listings = new Map<WorkingSetKind, WorkingSetEntry[]>();

/** Longest label kept — a 200-char task title would crowd out ten other rows. */
const MAX_LABEL = 70;

/**
 * How many rows reach the prompt. Local is a 4B model on a ~14 KB total budget
 * with ~12 KB reserved for the directive, so it gets a working set that fits the
 * slack; cloud can hold a whole register.
 */
export const WORKING_SET_CAP = { local: 12, cloud: 60 } as const;

function truncate(label: string): string {
  const clean = (label || '').replace(/\s+/g, ' ').trim() || '(untitled)';
  return clean.length > MAX_LABEL ? `${clean.slice(0, MAX_LABEL - 1)}…` : clean;
}

/**
 * Record what a `list_*` tool just returned. Rows without an id are dropped —
 * an entry with no id is exactly the thing this module exists to prevent.
 */
export function recordListing(
  kind: WorkingSetKind,
  rows: Array<{ id?: unknown; label?: unknown }>
): void {
  const entries: WorkingSetEntry[] = [];
  for (const row of rows || []) {
    if (typeof row?.id !== 'string' || !row.id.trim()) continue;
    entries.push({ id: row.id.trim(), label: truncate(String(row.label ?? '')) });
  }
  if (entries.length === 0) listings.delete(kind);
  else listings.set(kind, entries);
}

/** Hard cap on what one kind retains, so repeated creates cannot grow unbounded. */
const MAX_CREATED_KEPT = 60;

/**
 * Record a row Atlas just CREATED.
 *
 * `recordListing` only covered `list_*`, so the id of a row Atlas had just made
 * existed nowhere the next turn could see: history keeps prose, not tool
 * results, and the live-context snapshot is cached for 30 s. Asked to "mark the
 * task 'X' as in progress" seconds after creating it, the model had no id and
 * invented one — `No task with id a3f8c850-… exists here. Nothing was changed.`
 * Safe (the resolver refused) and useless.
 *
 * Prepended, not replacing: a create must not wipe the listing the user is
 * still reasoning about. Deduplicated by id so re-creating the same row cannot
 * push a real listing out.
 */
export function recordCreated(kind: WorkingSetKind, id: unknown, label: unknown): void {
  if (typeof id !== 'string' || !id.trim()) return;
  const cleanId = id.trim();
  const existing = listings.get(kind) ?? [];
  const withoutDupe = existing.filter((e) => e.id !== cleanId);
  const next = [{ id: cleanId, label: truncate(String(label ?? '')) }, ...withoutDupe];
  listings.set(kind, next.slice(0, MAX_CREATED_KEPT));
}

/** Drop everything — a new conversation must not inherit another one's ids. */
export function clearWorkingSet(): void {
  listings.clear();
}

/** Test/diagnostic access. */
export function getWorkingSet(kind: WorkingSetKind): WorkingSetEntry[] {
  return listings.get(kind) ?? [];
}

/**
 * Render for the live-context tail, or '' when there is nothing to say.
 *
 * `cap` is per kind, so listing tasks then RFIs does not push the tasks out.
 * When a listing is truncated the text says so and names the tool to call —
 * a partial list that reads as complete is what invites a fabricated id.
 */
export function renderWorkingSet(cap: number): string {
  if (listings.size === 0 || cap <= 0) return '';

  const blocks: string[] = [];
  for (const [kind, entries] of listings) {
    if (entries.length === 0) continue;
    const shown = entries.slice(0, cap);
    const lines = shown.map((e) => `- ${e.id}  ${e.label}`);
    const omitted = entries.length - shown.length;
    if (omitted > 0) {
      lines.push(`- …${omitted} more not listed — call list_${kindSlug(kind)} for the rest.`);
    }
    blocks.push(`${HEADING[kind]} (${entries.length}):\n${lines.join('\n')}`);
  }
  if (blocks.length === 0) return '';

  return [
    '## Ids you have already looked up',
    'Use these exact ids when you update or delete one of these rows.',
    'If the row you want is not here, call the matching list_* tool. Never invent an id.',
    '',
    blocks.join('\n\n'),
  ].join('\n');
}

function kindSlug(kind: WorkingSetKind): string {
  switch (kind) {
    case 'task': return 'tasks';
    case 'project': return 'projects';
    case 'note': return 'notes';
    case 'event': return 'events';
    case 'rfi': return 'rfis';
    case 'risk': return 'risks';
    case 'change order': return 'change_orders';
    case 'submittal': return 'submittals';
    case 'transmittal': return 'transmittals';
    case 'coordination interface': return 'coordination';
    case 'procurement bidder': return 'procurement';
    case 'deliverable': return 'deliverables';
    case 'contact': return 'contacts';
    case 'cost estimate': return 'cost_estimates';
    case 'artifact': return 'artifacts';
  }
}
