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
  /**
   * The effective project this id was recorded for (Stage 6). `undefined` is a
   * legacy/unstamped entry — it must NEVER be assumed to belong to the active
   * project, so the render guard fails it closed.
   */
  projectId?: string;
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
 *
 * `let` (not `const`) so a non-chat executor can run inside a throwaway set —
 * see `runIsolatedWorkingSet` — without ever touching the chat's set.
 */
let listings = new Map<WorkingSetKind, WorkingSetEntry[]>();

/**
 * The effective project the module is currently recording for. Set explicitly
 * by the caller (`setWorkingSetProject`), never derived here. Records made
 * without an explicit project are stamped with this value; when it changes the
 * whole set is dropped, so a missed caller-side clear cannot leak ids.
 */
let currentProjectId: string | undefined;

/** Normalise the several "no project" spellings to a single `undefined`. */
function normalizeProject(projectId: string | null | undefined): string | undefined {
  return projectId === null || projectId === undefined || projectId === ''
    ? undefined
    : projectId;
}

/**
 * Declare which project subsequent records belong to. A change clears the whole
 * set (defense in depth — the render-time guard below is the real boundary).
 * Safe to call repeatedly with the same value; that is the normal same-project
 * turn and must NOT wipe ids recorded moments earlier.
 */
export function setWorkingSetProject(projectId: string | null | undefined): void {
  const next = normalizeProject(projectId);
  if (next !== currentProjectId) {
    listings.clear();
    currentProjectId = next;
  }
}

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
 *
 * `projectId` is the effective project this listing belongs to. Omit it to use
 * the project declared via `setWorkingSetProject` (the normal production path);
 * pass it explicitly when the caller already knows it.
 */
export function recordListing(
  kind: WorkingSetKind,
  rows: Array<{ id?: unknown; label?: unknown }>,
  projectId?: string | null
): void {
  const effectiveProject = normalizeProject(
    projectId === undefined ? currentProjectId : projectId
  );
  const entries: WorkingSetEntry[] = [];
  for (const row of rows || []) {
    if (typeof row?.id !== 'string' || !row.id.trim()) continue;
    entries.push({
      id: row.id.trim(),
      label: truncate(String(row.label ?? '')),
      projectId: effectiveProject,
    });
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
export function recordCreated(
  kind: WorkingSetKind,
  id: unknown,
  label: unknown,
  projectId?: string | null
): void {
  if (typeof id !== 'string' || !id.trim()) return;
  const effectiveProject = normalizeProject(
    projectId === undefined ? currentProjectId : projectId
  );
  const cleanId = id.trim();
  const existing = listings.get(kind) ?? [];
  const withoutDupe = existing.filter((e) => e.id !== cleanId);
  const next = [
    { id: cleanId, label: truncate(String(label ?? '')), projectId: effectiveProject },
    ...withoutDupe,
  ];
  listings.set(kind, next.slice(0, MAX_CREATED_KEPT));
}

/** Drop everything — a new conversation must not inherit another one's ids. */
export function clearWorkingSet(): void {
  listings.clear();
  currentProjectId = undefined;
}

/** The project subsequent records are stamped with (test/diagnostic + the
 * `toolExecutor` boundary, which compares it to the execution's project). */
export function getWorkingSetProject(): string | undefined {
  return currentProjectId;
}

/**
 * Stage 6 Phase 2 (B2) — run ONE tool execution inside an isolated working set.
 *
 * `currentProjectId` is module-global and set by the CHAT context. A non-chat
 * executor (the autonomous loop, the Telegram/renderer bridge) may run a
 * Project-B tool call while that global still holds Project A, so an id it
 * records would be MISATTRIBUTED to A and then leak into A's next prompt. A
 * stamped entry is only a recall aid, but an explicit id is target resolution's
 * highest-priority signal, so a misattributed id is a write hazard.
 *
 * This swaps in a fresh set stamped with the EXECUTION's project for the
 * duration of the call, then discards everything recorded during it and restores
 * the caller's set. The isolation is complete — the executor's temporary state
 * can neither be shown under another project nor evict the chat's own ids.
 *
 * Await-aware by construction: the caller must `await` the returned promise, so
 * the restore runs after the async tool body, not when the promise is created.
 */
export async function runIsolatedWorkingSet<T>(
  projectId: string | null | undefined,
  fn: () => Promise<T> | T
): Promise<T> {
  const outerListings = listings;
  const outerProject = currentProjectId;
  listings = new Map();
  currentProjectId = normalizeProject(projectId);
  try {
    return await fn();
  } finally {
    listings = outerListings;
    currentProjectId = outerProject;
  }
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
 *
 * Stage 6 — the render-time project guard is the ACTUAL safety boundary
 * (caller discipline is insufficient: the global chat panel uses one constant
 * conversationId across every project, so a project switch cannot depend on a
 * conversation-id clear).
 *
 *   • `effectiveProjectId` present: every stored entry must carry exactly that
 *     project. A legacy/unstamped entry, or an entry from another project,
 *     renders NOTHING and the stale set is dropped.
 *   • `effectiveProjectId` absent (no active project): project-scoped ids must
 *     NOT render. Only genuinely unstamped legacy entries may (so the
 *     non-project callers' existing behaviour is unchanged).
 *
 * A mismatched render never mutates canonical data or target resolution — it
 * only drops the recall aid.
 */
export function renderWorkingSet(cap: number, effectiveProjectId?: string | null): string {
  if (listings.size === 0 || cap <= 0) return '';

  const effective = normalizeProject(effectiveProjectId);
  const projectAware = effective !== undefined;

  let matches: boolean;
  if (projectAware) {
    matches = [...listings.values()].every((entries) =>
      entries.every((e) => e.projectId === effective)
    );
  } else {
    matches = [...listings.values()].every((entries) =>
      entries.every((e) => e.projectId === undefined)
    );
  }

  if (!matches) {
    // Fail closed: a foreign or unstamped id must never be offered as
    // "already looked up", because an explicit id is targetResolution's
    // highest-priority signal. Drop the whole set rather than render a subset.
    const hadForeignStamp = [...listings.values()].some((entries) =>
      entries.some((e) => e.projectId !== effective)
    );
    const reason = projectAware
      ? 'does not match the effective project'
      : 'is project-scoped but no project is active';
    if (hadForeignStamp) {
      console.warn(
        `[WorkingSet] Dropping recall ids that ${reason}. Nothing was rendered.`
      );
    }
    listings.clear();
    currentProjectId = undefined;
    return '';
  }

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
