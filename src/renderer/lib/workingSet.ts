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
 *
 * Stage 6 Phase 2 (D1) — the state is an OBJECT, not a pair of module globals
 * swapped across an `await`. A non-chat executor (the autonomous loop, the
 * Telegram/renderer bridge) gets its OWN `WorkingSetState` and discards it when
 * the call returns; the chat's state is never swapped out, so two overlapping
 * executions can never corrupt each other or the chat's recall set.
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

/** A row a `list_*` tool returned. `projectId` is the row's OWN project, when known. */
export interface WorkingSetRow {
  id?: unknown;
  label?: unknown;
  projectId?: string | null;
}

/**
 * One working set. The chat conversation owns exactly one instance
 * (`chatWorkingSet`); a non-chat execution owns a private one for the duration
 * of its call and never touches the chat's.
 */
export interface WorkingSetState {
  listings: Map<WorkingSetKind, WorkingSetEntry[]>;
  currentProjectId: string | undefined;
}

/** A fresh, empty set — optionally declaring the project it records for. */
export function createWorkingSetState(
  projectId?: string | null
): WorkingSetState {
  return { listings: new Map(), currentProjectId: normalizeProject(projectId) };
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
 * The chat conversation's live set. Only the chat path records here; an
 * isolated execution records into its own `WorkingSetState` and discards it.
 */
const chatWorkingSet: WorkingSetState = createWorkingSetState();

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
  if (next !== chatWorkingSet.currentProjectId) {
    chatWorkingSet.listings.clear();
    chatWorkingSet.currentProjectId = next;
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
 * Record what a `list_*` tool just returned INTO `state`. Rows without an id are
 * dropped — an entry with no id is exactly the thing this module exists to
 * prevent.
 *
 * Stage 6 Phase 2 (D2): an entry is stamped with the project the ROW ITSELF
 * belongs to when the row carries one. A global/mixed listing (rows from more
 * than one project, or `list_projects`) therefore stamps each entry with its own
 * project rather than the ambient chat project, and the render guard fails the
 * mixed set closed. Only rows with no ownership fall back to the execution's
 * declared project (`projectId`, else `state.currentProjectId`).
 */
export function recordListingInto(
  state: WorkingSetState,
  kind: WorkingSetKind,
  rows: WorkingSetRow[],
  projectId?: string | null
): void {
  const fallback = normalizeProject(
    projectId === undefined ? state.currentProjectId : projectId
  );
  const entries: WorkingSetEntry[] = [];
  for (const row of rows || []) {
    if (typeof row?.id !== 'string' || !row.id.trim()) continue;
    entries.push({
      id: row.id.trim(),
      label: truncate(String(row.label ?? '')),
      projectId: normalizeProject(row.projectId) ?? fallback,
    });
  }
  if (entries.length === 0) state.listings.delete(kind);
  else state.listings.set(kind, entries);
}

/**
 * Record what a `list_*` tool returned into the CHAT set (the normal
 * production path). See `recordListingInto` for the stamping rule.
 */
export function recordListing(
  kind: WorkingSetKind,
  rows: WorkingSetRow[],
  projectId?: string | null
): void {
  recordListingInto(chatWorkingSet, kind, rows, projectId);
}

/** Hard cap on what one kind retains, so repeated creates cannot grow unbounded. */
const MAX_CREATED_KEPT = 60;

/**
 * Record a row Atlas just CREATED, INTO `state`.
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
export function recordCreatedInto(
  state: WorkingSetState,
  kind: WorkingSetKind,
  id: unknown,
  label: unknown,
  projectId?: string | null
): void {
  if (typeof id !== 'string' || !id.trim()) return;
  const effectiveProject = normalizeProject(
    projectId === undefined ? state.currentProjectId : projectId
  );
  const cleanId = id.trim();
  const existing = state.listings.get(kind) ?? [];
  const withoutDupe = existing.filter((e) => e.id !== cleanId);
  const next = [
    { id: cleanId, label: truncate(String(label ?? '')), projectId: effectiveProject },
    ...withoutDupe,
  ];
  state.listings.set(kind, next.slice(0, MAX_CREATED_KEPT));
}

/** Record a just-created row into the CHAT set (the normal production path). */
export function recordCreated(
  kind: WorkingSetKind,
  id: unknown,
  label: unknown,
  projectId?: string | null
): void {
  recordCreatedInto(chatWorkingSet, kind, id, label, projectId);
}

/** Drop everything — a new conversation must not inherit another one's ids. */
export function clearWorkingSet(): void {
  chatWorkingSet.listings.clear();
  chatWorkingSet.currentProjectId = undefined;
}

/** The project subsequent records are stamped with (test/diagnostic + the
 * `toolExecutor` boundary, which compares it to the execution's project). */
export function getWorkingSetProject(): string | undefined {
  return chatWorkingSet.currentProjectId;
}

/** Test/diagnostic access. */
export function getWorkingSet(kind: WorkingSetKind): WorkingSetEntry[] {
  return chatWorkingSet.listings.get(kind) ?? [];
}

/**
 * STAGE 6 PHASE 7 — a read-only snapshot of the chat working set, so the live
 * ContextBundle can carry the ids as `working_set` candidates instead of a raw
 * appended block. Returns copies; the caller must not mutate the live set.
 */
export function snapshotChatWorkingSet(): Array<{ kind: WorkingSetKind; entries: WorkingSetEntry[] }> {
  return [...chatWorkingSet.listings.entries()].map(([kind, entries]) => ({
    kind,
    entries: entries.map((e) => ({ ...e })),
  }));
}

/** The project the chat set is currently stamped for (render-guard input). */
export function chatWorkingSetProject(): string | undefined {
  return chatWorkingSet.currentProjectId;
}

/** Entries recorded in a given (possibly execution-local) state for one kind. */
export function getWorkingSetFrom(state: WorkingSetState, kind: WorkingSetKind): WorkingSetEntry[] {
  return state.listings.get(kind) ?? [];
}

/**
 * Render `state` for the live-context tail, or '' when there is nothing to say.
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
export function renderWorkingSetState(
  state: WorkingSetState,
  cap: number,
  effectiveProjectId?: string | null
): string {
  if (state.listings.size === 0 || cap <= 0) return '';

  const effective = normalizeProject(effectiveProjectId);
  const projectAware = effective !== undefined;

  let matches: boolean;
  if (projectAware) {
    matches = [...state.listings.values()].every((entries) =>
      entries.every((e) => e.projectId === effective)
    );
  } else {
    matches = [...state.listings.values()].every((entries) =>
      entries.every((e) => e.projectId === undefined)
    );
  }

  if (!matches) {
    // Fail closed: a foreign or unstamped id must never be offered as
    // "already looked up", because an explicit id is targetResolution's
    // highest-priority signal. Drop the whole set rather than render a subset.
    const hadForeignStamp = [...state.listings.values()].some((entries) =>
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
    state.listings.clear();
    state.currentProjectId = undefined;
    return '';
  }

  const blocks: string[] = [];
  for (const [kind, entries] of state.listings) {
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

/**
 * Render the CHAT set for the live-context tail. See `renderWorkingSetState`.
 */
export function renderWorkingSet(cap: number, effectiveProjectId?: string | null): string {
  return renderWorkingSetState(chatWorkingSet, cap, effectiveProjectId);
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
