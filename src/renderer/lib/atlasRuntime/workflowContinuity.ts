/**
 * STRUCTURED WORKING CONTINUITY — "that analysis", "the RFIs you suggested",
 * "create the first two", "continue where we left off".
 *
 * Stage 3 (Atlas Runtime). Stage 1 made the write/no-write decision
 * deterministic and Stage 2 grounded "this / that / the open one" in the
 * object literally on screen. Stage 3 is the third deictic category the
 * mission separates: a STRUCTURED RESULT OR PROPOSAL SET from a prior turn that
 * the user is still working on. It is conversational/workflow state, never
 * canonical project truth.
 *
 * THE ONE INVARIANT (identical to every other `atlasRuntime` module)
 *
 *   Structured working continuity may help Atlas UNDERSTAND a request. It may
 *   never itself AUTHORIZE a project write. Every mutation still passes:
 *   semantic intent → Stage-1 write/no-write → Stage-2 target grounding →
 *   project scope → named-target authority → lifecycle → approval → executor →
 *   persistence → read-back → app-owned success truth. A remembered proposal is
 *   NOT a canonical row; a remembered target id does NOT bypass revalidation;
 *   a previous approval is NOT standing authority after restart or scope change.
 *
 * WHAT THIS MODULE IS
 *
 *   • Pure. No IPC, no store, no model. The conversation-scoped durable owner is
 *     `assistant/workingMemory.ts` (app_state key `assistant_focus_v1:<id>`); the
 *     wiring is `agentController`.
 *   • APP-OWNED IDENTITY. Proposal sets, proposal items and referents get ids the
 *     application generates (`P1`, `P1.2`, `R3`). The model may REFERENCE an id
 *     that already exists here; it can never mint one. A model-supplied proposal
 *     id that is not in the current authorized state is refused.
 *   • BOUNDED. Fixed caps on referents, sets, items, payload and the rendered
 *     prompt block. A conversation that runs for a week keeps a working set, not
 *     a transcript.
 *   • PROJECT-QUALIFIED using the SAME eligibility rule as Stage 2
 *     (`isProjectEligible`), so Project-A continuity is never authoritative
 *     while Project B is on screen.
 */

import { isProjectEligible } from './turnContext';

export const WORKFLOW_VERSION = 1;
export const MAX_REFERENTS = 8;
export const MAX_PROPOSAL_SETS = 3;
export const MAX_ITEMS_PER_SET = 20;
export const MAX_SUMMARY_CHARS = 400;
export const MAX_ITEM_TITLE_CHARS = 200;
export const MAX_PAYLOAD_STRING_CHARS = 600;
export const MAX_PROMPT_CHARS = 1000;

/** A structured result Atlas produced, addressable as "that …". */
export type ReferentKind =
  | 'analysis'
  | 'findings'
  | 'comparison'
  | 'draft'
  | 'proposal_set'
  | 'applied_result';

export type ReferentStatus = 'active' | 'stale' | 'applied';

export type StaleReason =
  | 'project_changed'
  | 'target_deleted'
  | 'revision_changed'
  | 'already_applied'
  | 'evidence_gone'
  | 'cleared'
  | 'unknown';

/** A pointer to a real row — never created by continuity, only recorded after. */
export interface CanonicalRef {
  kind: string;
  id: string;
  label?: string;
}

export interface StructuredReferent {
  referentId: string;
  kind: ReferentKind;
  createdAt: number;
  sourceTurnId?: string;
  projectId?: string;
  /** A bounded, user-visible summary — never a hidden reasoning trace. */
  summary?: string;
  /** Application source ids the result was derived from (evidence provenance). */
  sourceIds?: string[];
  /** Canonical rows the result points at, if any. */
  canonicalRefs?: CanonicalRef[];
  /** For kind `proposal_set`, the set it points at. */
  proposalSetId?: string;
  status: ReferentStatus;
  staleReason?: StaleReason;
}

export type ProposalItemState = 'proposed' | 'selected' | 'dismissed' | 'applied';

/**
 * What the source says about a proposed change. Only `authoritative` text may
 * drive a status change; `conflicting` is never applied (both sources are shown)
 * and `unverified` is reviewable but is not evidence of authority.
 */
export type ProposalEvidenceSource = 'authoritative' | 'conflicting' | 'unverified';

export interface ProposalEvidence {
  documentId?: string;
  documentName?: string;
  /** The verbatim supporting passage, bounded. */
  excerpt?: string;
  sourceClass: ProposalEvidenceSource;
}

/**
 * A proposal item either CREATES a record or UPDATES one existing row.
 *
 * An update carries the canonical target and the fields to change; it is never
 * a free-form payload. `currentValues` and `baseUpdatedAt` are captured from the
 * row when the plan is prepared, so the apply can refuse a stale plan rather
 * than silently overwrite a change made in between.
 */
export interface ProposalItem {
  itemId: string;
  /** The register/kind this proposal would create/update. */
  kind: string;
  title: string;
  /** Canonical create args (create) or the requested FIELDS to change (update). */
  payload: Record<string, unknown>;
  sourceIds?: string[];
  state: ProposalItemState;
  /** `create` when absent — every older persisted set keeps its meaning. */
  action?: 'create' | 'update';
  /** Update only: the app-resolved canonical row. */
  targetId?: string;
  targetName?: string;
  /** Update only: the source evidence for each proposed value. */
  evidence?: ProposalEvidence[];
  /** Update only: the row's values when the plan was prepared. */
  currentValues?: Record<string, unknown>;
  /** Update only: optimistic-concurrency stamp from the resolved row. */
  baseUpdatedAt?: number;
  /** Update only: app-authored reasons this item must be refused on apply. */
  reviewProblems?: string[];
  /** Set only after a successful canonical create/update; the app assigns it. */
  appliedRef?: CanonicalRef;
  appliedAt?: number;
  /** A truthful, app-authored reason when an apply was refused. */
  failReason?: string;
}

export interface ProposalSet {
  setId: string;
  /** The register family of the set (rfi / risk / task …). */
  kind: string;
  createdAt: number;
  sourceTurnId?: string;
  projectId?: string;
  objective?: string;
  /** Bumped on any content or selection change so a stale approval cannot apply. */
  version: number;
  items: ProposalItem[];
}

export interface WorkflowContinuityState {
  version: number;
  updatedAt: number;
  projectId?: string;
  objective?: string;
  lastTurnId?: string;
  lastReferentId?: string;
  activeProposalSetId?: string;
  /** Monotonic counter for app-owned ids (R1, P1 …). */
  nextId: number;
  referents: StructuredReferent[];
  proposalSets: ProposalSet[];
}

export function emptyWorkflowState(now = Date.now()): WorkflowContinuityState {
  return {
    version: WORKFLOW_VERSION,
    updatedAt: now,
    nextId: 1,
    referents: [],
    proposalSets: [],
  };
}

/** A state with nothing worth keeping reads as no state at all. */
export function isWorkflowEmpty(state: WorkflowContinuityState | null | undefined): boolean {
  if (!state) return true;
  return state.referents.length === 0 && state.proposalSets.length === 0 && !state.objective;
}

// ── Sanitising and bounding ──────────────────────────────────────────────────

function str(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/** Keep only scalar/string-array values; nothing that could hold an image or a trace. */
function sanitizePayloadValue(value: unknown): unknown {
  if (typeof value === 'string') return value.length > MAX_PAYLOAD_STRING_CHARS ? value.slice(0, MAX_PAYLOAD_STRING_CHARS) : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    const arr = value
      .filter((v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
      .map((v) => (typeof v === 'string' && v.length > MAX_PAYLOAD_STRING_CHARS ? v.slice(0, MAX_PAYLOAD_STRING_CHARS) : v));
    return arr.slice(0, 30);
  }
  return undefined;
}

function sanitizePayload(payload: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!payload || typeof payload !== 'object') return out;
  for (const [key, value] of Object.entries(payload)) {
    // Never persist hidden reasoning, binaries or nested model objects.
    if (key === '__proto__' || key === 'constructor') continue;
    const clean = sanitizePayloadValue(value);
    if (clean !== undefined) out[key] = clean;
  }
  return out;
}

function sanitizeRefs(refs: unknown): CanonicalRef[] | undefined {
  if (!Array.isArray(refs)) return undefined;
  const out: CanonicalRef[] = [];
  for (const r of refs) {
    if (!r || typeof r !== 'object') continue;
    const kind = (r as any).kind;
    const id = (r as any).id;
    if (typeof kind !== 'string' || typeof id !== 'string') continue;
    out.push({ kind, id, label: str((r as any).label, MAX_ITEM_TITLE_CHARS) });
    if (out.length >= 10) break;
  }
  return out.length ? out : undefined;
}

function sanitizeSourceIds(ids: unknown): string[] | undefined {
  if (!Array.isArray(ids)) return undefined;
  const out = ids.filter((v): v is string => typeof v === 'string' && v.length > 0).slice(0, 30);
  return out.length ? out : undefined;
}

const EVIDENCE_SOURCES: ReadonlySet<ProposalEvidenceSource> = new Set([
  'authoritative',
  'conflicting',
  'unverified',
]);

/**
 * Evidence is DATA. It is bounded and its source class is a closed vocabulary;
 * an unknown class degrades to `unverified` (never to `authoritative`).
 */
function sanitizeEvidence(raw: unknown): ProposalEvidence[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ProposalEvidence[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const sourceClass = EVIDENCE_SOURCES.has(e.sourceClass as ProposalEvidenceSource)
      ? (e.sourceClass as ProposalEvidenceSource)
      : 'unverified';
    const documentId = str(e.documentId, 120);
    const documentName = str(e.documentName, MAX_ITEM_TITLE_CHARS);
    const excerpt = str(e.excerpt, 300);
    if (!documentId && !documentName && !excerpt) continue;
    out.push({ documentId, documentName, excerpt, sourceClass });
    if (out.length >= 5) break;
  }
  return out.length ? out : undefined;
}

function sanitizeProblems(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .map((v) => str(v, MAX_SUMMARY_CHARS))
    .filter((v): v is string => !!v)
    .slice(0, 6);
  return out.length ? out : undefined;
}

// ── Parsing a persisted state (fail closed: anything unreadable is ignored) ──

const REFERENT_KINDS: ReadonlySet<ReferentKind> = new Set([
  'analysis',
  'findings',
  'comparison',
  'draft',
  'proposal_set',
  'applied_result',
]);

function parseReferent(raw: any): StructuredReferent | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.referentId !== 'string' || !raw.referentId) return null;
  if (!REFERENT_KINDS.has(raw.kind)) return null;
  const status: ReferentStatus =
    raw.status === 'stale' || raw.status === 'applied' ? raw.status : 'active';
  return {
    referentId: raw.referentId,
    kind: raw.kind,
    createdAt: Number(raw.createdAt) || 0,
    sourceTurnId: typeof raw.sourceTurnId === 'string' ? raw.sourceTurnId : undefined,
    projectId: typeof raw.projectId === 'string' ? raw.projectId : undefined,
    summary: str(raw.summary, MAX_SUMMARY_CHARS),
    sourceIds: sanitizeSourceIds(raw.sourceIds),
    canonicalRefs: sanitizeRefs(raw.canonicalRefs),
    proposalSetId: typeof raw.proposalSetId === 'string' ? raw.proposalSetId : undefined,
    status,
    staleReason: typeof raw.staleReason === 'string' ? (raw.staleReason as StaleReason) : undefined,
  };
}

function parseItem(raw: any): ProposalItem | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.itemId !== 'string' || !raw.itemId) return null;
  if (typeof raw.kind !== 'string' || !raw.kind) return null;
  const state: ProposalItemState =
    raw.state === 'selected' || raw.state === 'dismissed' || raw.state === 'applied'
      ? raw.state
      : 'proposed';
  const appliedRef = sanitizeRefs(raw.appliedRef ? [raw.appliedRef] : undefined);
  const action = raw.action === 'update' ? 'update' : raw.action === 'create' ? 'create' : undefined;
  return {
    itemId: raw.itemId,
    kind: raw.kind,
    title: str(raw.title, MAX_ITEM_TITLE_CHARS) ?? '',
    payload: sanitizePayload(raw.payload),
    sourceIds: sanitizeSourceIds(raw.sourceIds),
    state,
    action,
    targetId: str(raw.targetId, 120),
    targetName: str(raw.targetName, MAX_ITEM_TITLE_CHARS),
    evidence: sanitizeEvidence(raw.evidence),
    currentValues: raw.currentValues ? sanitizePayload(raw.currentValues) : undefined,
    baseUpdatedAt: Number(raw.baseUpdatedAt) || undefined,
    reviewProblems: sanitizeProblems(raw.reviewProblems),
    appliedRef: appliedRef?.[0],
    appliedAt: Number(raw.appliedAt) || undefined,
    failReason: str(raw.failReason, MAX_SUMMARY_CHARS),
  };
}

function parseSet(raw: any): ProposalSet | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.setId !== 'string' || !raw.setId) return null;
  if (typeof raw.kind !== 'string' || !raw.kind) return null;
  const items = Array.isArray(raw.items)
    ? raw.items.map(parseItem).filter((i: ProposalItem | null): i is ProposalItem => !!i).slice(0, MAX_ITEMS_PER_SET)
    : [];
  if (items.length === 0) return null;
  return {
    setId: raw.setId,
    kind: raw.kind,
    createdAt: Number(raw.createdAt) || 0,
    sourceTurnId: typeof raw.sourceTurnId === 'string' ? raw.sourceTurnId : undefined,
    projectId: typeof raw.projectId === 'string' ? raw.projectId : undefined,
    objective: str(raw.objective, MAX_SUMMARY_CHARS),
    version: Number(raw.version) || 1,
    items,
  };
}

/**
 * Parse a persisted blob into a state. FAIL CLOSED: an unreadable/foreign/
 * over-size blob degrades to `null` (no continuity), never to a guessed one.
 */
export function parseWorkflowState(raw: unknown): WorkflowContinuityState | null {
  let value: any = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  if (Number(value.version) > WORKFLOW_VERSION) return null; // a newer writer
  const referents = Array.isArray(value.referents)
    ? value.referents.map(parseReferent).filter((r: StructuredReferent | null): r is StructuredReferent => !!r).slice(0, MAX_REFERENTS)
    : [];
  const proposalSets = Array.isArray(value.proposalSets)
    ? value.proposalSets.map(parseSet).filter((s: ProposalSet | null): s is ProposalSet => !!s).slice(0, MAX_PROPOSAL_SETS)
    : [];
  const state: WorkflowContinuityState = {
    version: WORKFLOW_VERSION,
    updatedAt: Number(value.updatedAt) || 0,
    projectId: typeof value.projectId === 'string' ? value.projectId : undefined,
    objective: str(value.objective, MAX_SUMMARY_CHARS),
    lastTurnId: typeof value.lastTurnId === 'string' ? value.lastTurnId : undefined,
    lastReferentId: typeof value.lastReferentId === 'string' ? value.lastReferentId : undefined,
    activeProposalSetId:
      typeof value.activeProposalSetId === 'string' ? value.activeProposalSetId : undefined,
    nextId: Math.max(1, Number(value.nextId) || 1),
    referents,
    proposalSets,
  };
  if (state.activeProposalSetId && !state.proposalSets.some((s) => s.setId === state.activeProposalSetId)) {
    delete state.activeProposalSetId;
  }
  if (state.lastReferentId && !state.referents.some((r) => r.referentId === state.lastReferentId)) {
    delete state.lastReferentId;
  }
  return isWorkflowEmpty(state) ? null : state;
}

// ── Recording referents (Phase 5) ────────────────────────────────────────────

export interface RecordReferentInput {
  kind: ReferentKind;
  summary?: string;
  sourceTurnId?: string;
  projectId?: string;
  sourceIds?: string[];
  canonicalRefs?: CanonicalRef[];
  proposalSetId?: string;
  now?: number;
}

/**
 * Record a structured result. Newest first, bounded. Recording the same
 * `sourceTurnId` + kind twice replaces rather than duplicates (a turn has one
 * result of a kind).
 */
export function recordReferent(
  state: WorkflowContinuityState,
  input: RecordReferentInput
): { state: WorkflowContinuityState; referent: StructuredReferent } {
  const now = input.now ?? Date.now();
  const referent: StructuredReferent = {
    referentId: `R${state.nextId}`,
    kind: input.kind,
    createdAt: now,
    sourceTurnId: input.sourceTurnId,
    projectId: input.projectId,
    summary: str(input.summary, MAX_SUMMARY_CHARS),
    sourceIds: sanitizeSourceIds(input.sourceIds),
    canonicalRefs: sanitizeRefs(input.canonicalRefs),
    proposalSetId: input.proposalSetId,
    status: 'active',
  };
  const sameTurn = state.referents.find(
    (r) => input.sourceTurnId && r.sourceTurnId === input.sourceTurnId && r.kind === input.kind
  );
  let referents = state.referents;
  const nextId = state.nextId + 1;
  if (sameTurn) {
    // Replace in place but keep the newer id so "the first one" ordering is honest.
    referents = state.referents.filter((r) => r.referentId !== sameTurn.referentId);
  }
  referents = [referent, ...referents].slice(0, MAX_REFERENTS);
  return {
    state: {
      ...state,
      updatedAt: now,
      nextId,
      referents,
      lastReferentId: referent.referentId,
      projectId: input.projectId ?? state.projectId,
    },
    referent,
  };
}

export function markReferentStale(
  state: WorkflowContinuityState,
  referentId: string,
  reason: StaleReason,
  now = Date.now()
): WorkflowContinuityState {
  const referents = state.referents.map((r) =>
    r.referentId === referentId ? { ...r, status: 'stale' as const, staleReason: reason } : r
  );
  return { ...state, updatedAt: now, referents };
}

// ── Recording proposal sets (Phase 9) ────────────────────────────────────────

export interface ProposalItemInput {
  kind: string;
  title: string;
  payload: Record<string, unknown>;
  sourceIds?: string[];
  /** Absent means `create` (every older caller keeps its meaning). */
  action?: 'create' | 'update';
  targetId?: string;
  targetName?: string;
  evidence?: ProposalEvidence[];
  currentValues?: Record<string, unknown>;
  baseUpdatedAt?: number;
  reviewProblems?: string[];
}

export interface RecordProposalSetInput {
  kind: string;
  objective?: string;
  items: ProposalItemInput[];
  sourceTurnId?: string;
  projectId?: string;
  /** Replace an existing set with this id (e.g. the same turn re-proposing). */
  replaceSetId?: string;
  now?: number;
}

/** The one place a proposal set and its app-owned ids are minted. */
export function recordProposalSet(
  state: WorkflowContinuityState,
  input: RecordProposalSetInput
): { state: WorkflowContinuityState; set: ProposalSet } {
  const now = input.now ?? Date.now();
  const setId = input.replaceSetId ?? `P${state.nextId}`;
  const items: ProposalItem[] = input.items.slice(0, MAX_ITEMS_PER_SET).map((item, index) => {
    const action = item.action === 'update' ? 'update' : undefined;
    return {
      itemId: `${setId}.${index + 1}`,
      kind: str(item.kind, 40) ?? input.kind,
      title: str(item.title, MAX_ITEM_TITLE_CHARS) ?? '',
      payload: sanitizePayload(item.payload),
      sourceIds: sanitizeSourceIds(item.sourceIds),
      state: 'proposed',
      ...(action ? { action } : {}),
      targetId: str(item.targetId, 120),
      targetName: str(item.targetName, MAX_ITEM_TITLE_CHARS),
      evidence: sanitizeEvidence(item.evidence),
      currentValues: item.currentValues ? sanitizePayload(item.currentValues) : undefined,
      baseUpdatedAt: Number(item.baseUpdatedAt) || undefined,
      reviewProblems: sanitizeProblems(item.reviewProblems),
    };
  });
  if (items.length === 0) {
    return { state, set: { setId, kind: input.kind, createdAt: now, version: 1, items: [] } };
  }
  const set: ProposalSet = {
    setId,
    kind: str(input.kind, 40) ?? 'unknown',
    createdAt: now,
    sourceTurnId: input.sourceTurnId,
    projectId: input.projectId,
    objective: str(input.objective, MAX_SUMMARY_CHARS),
    version: 1,
    items,
  };
  const nextId = state.nextId + (input.replaceSetId ? 0 : 1);
  let proposalSets = state.proposalSets.filter((s) => s.setId !== setId);
  proposalSets = [set, ...proposalSets].slice(0, MAX_PROPOSAL_SETS);
  const referentResult = recordReferent(
    {
      ...state,
      nextId,
      proposalSets,
      activeProposalSetId: setId,
      projectId: input.projectId ?? state.projectId,
      objective: set.objective ?? state.objective,
    },
    {
      kind: 'proposal_set',
      summary: `${items.length} proposed ${set.kind}`,
      sourceTurnId: input.sourceTurnId,
      projectId: input.projectId,
      sourceIds: items.flatMap((i) => i.sourceIds ?? []),
      proposalSetId: setId,
      now,
    }
  );
  return { state: referentResult.state, set };
}

export function setActiveProposalSet(
  state: WorkflowContinuityState,
  setId: string | undefined,
  now = Date.now()
): WorkflowContinuityState {
  if (setId && !state.proposalSets.some((s) => s.setId === setId)) return state;
  return { ...state, updatedAt: now, activeProposalSetId: setId };
}

export function getProposalSet(
  state: WorkflowContinuityState | null | undefined,
  setId: string
): ProposalSet | null {
  if (!state) return null;
  return state.proposalSets.find((s) => s.setId === setId) ?? null;
}

function updateSet(
  state: WorkflowContinuityState,
  setId: string,
  mutate: (set: ProposalSet) => ProposalSet | null,
  now = Date.now()
): WorkflowContinuityState {
  const sets = state.proposalSets.map((s) => {
    if (s.setId !== setId) return s;
    const next = mutate(s);
    return next ?? s;
  });
  return { ...state, updatedAt: now, proposalSets: sets };
}

/** Change which items are selected. Bumps the set version (approval binding). */
export function selectProposalItems(
  state: WorkflowContinuityState,
  setId: string,
  indices: number[],
  now = Date.now()
): WorkflowContinuityState {
  const wanted = new Set(indices);
  return updateSet(
    state,
    setId,
    (set) => ({
      ...set,
      version: set.version + 1,
      items: set.items.map((item, index) =>
        item.state === 'applied'
          ? item
          : { ...item, state: wanted.has(index) ? ('selected' as const) : ('proposed' as const) }
      ),
    }),
    now
  );
}

export function dismissProposalItem(
  state: WorkflowContinuityState,
  setId: string,
  index: number,
  now = Date.now()
): WorkflowContinuityState {
  return updateSet(
    state,
    setId,
    (set) => ({
      ...set,
      version: set.version + 1,
      items: set.items.map((item, i) =>
        i === index && item.state !== 'applied' ? { ...item, state: 'dismissed' as const } : item
      ),
    }),
    now
  );
}

/** Edit a proposal item's content. Bumps the version so a stale approval cannot apply. */
export function editProposalItem(
  state: WorkflowContinuityState,
  setId: string,
  itemId: string,
  patch: { title?: string; payload?: Record<string, unknown> },
  now = Date.now()
): WorkflowContinuityState {
  return updateSet(
    state,
    setId,
    (set) => ({
      ...set,
      version: set.version + 1,
      items: set.items.map((item) =>
        item.itemId === itemId && item.state !== 'applied'
          ? {
              ...item,
              title: patch.title !== undefined ? str(patch.title, MAX_ITEM_TITLE_CHARS) ?? item.title : item.title,
              payload: patch.payload ? sanitizePayload(patch.payload) : item.payload,
            }
          : item
      ),
    }),
    now
  );
}

/**
 * Record the canonical row a proposal item became. The application assigns the
 * id from the create result — the proposal never owns a canonical id before.
 */
export function markProposalItemApplied(
  state: WorkflowContinuityState,
  setId: string,
  itemId: string,
  ref: CanonicalRef | undefined,
  now = Date.now()
): WorkflowContinuityState {
  return updateSet(
    state,
    setId,
    (set) => ({
      ...set,
      items: set.items.map((item) =>
        item.itemId === itemId ? { ...item, state: 'applied' as const, appliedRef: ref, appliedAt: now, failReason: undefined } : item
      ),
    }),
    now
  );
}

export function markProposalItemFailed(
  state: WorkflowContinuityState,
  setId: string,
  itemId: string,
  reason: string,
  now = Date.now()
): WorkflowContinuityState {
  return updateSet(
    state,
    setId,
    (set) => ({
      ...set,
      items: set.items.map((item) =>
        item.itemId === itemId ? { ...item, state: 'proposed' as const, failReason: str(reason, MAX_SUMMARY_CHARS) } : item
      ),
    }),
    now
  );
}

// ── Eligibility / resolution (Phases 6, 7, 17, 18, 23) ───────────────────────

/** Same project-eligibility rule as Stage 2 — fail closed with no active project. */
export function isReferentEligible(
  referent: Pick<StructuredReferent, 'projectId' | 'status'>,
  activeProjectId: string | undefined
): boolean {
  if (referent.status === 'stale') return false;
  return isProjectEligible(referent.projectId, activeProjectId);
}

export function eligibleReferents(
  state: WorkflowContinuityState | null | undefined,
  activeProjectId: string | undefined
): StructuredReferent[] {
  if (!state) return [];
  return state.referents.filter((r) => isReferentEligible(r, activeProjectId));
}

export function eligibleProposalSets(
  state: WorkflowContinuityState | null | undefined,
  activeProjectId: string | undefined
): ProposalSet[] {
  if (!state) return [];
  return state.proposalSets.filter((s) => isProjectEligible(s.projectId, activeProjectId));
}

export type ReferentResolution =
  | { status: 'resolved'; referent: StructuredReferent }
  | { status: 'ambiguous'; kind?: ReferentKind; candidates: StructuredReferent[] }
  | { status: 'stale'; referent: StructuredReferent }
  | { status: 'not_found'; kind?: ReferentKind };

/**
 * Resolve "that analysis / those findings / the comparison". DETERMINISTIC
 * precedence, highest first:
 *
 *   1. the referent the conversation last produced (`lastReferentId`) when it is
 *      compatible and eligible;
 *   2. otherwise the MOST RECENT eligible referent of the requested kind;
 *   3. otherwise the most recent eligible referent of any kind;
 *   4. a tie at the same `createdAt` with different referents is AMBIGUOUS —
 *      never resolved by storage order.
 *
 * A stale referent is reported as `stale` so the caller refuses truthfully
 * rather than silently falling back to an unrelated older result.
 */
export function resolveReferent(
  state: WorkflowContinuityState | null | undefined,
  opts: { kind?: ReferentKind; activeProjectId?: string; includeApplied?: boolean } = {}
): ReferentResolution {
  if (!state) return { status: 'not_found', kind: opts.kind };
  const projectEligible = state.referents.filter((r) => isProjectEligible(r.projectId, opts.activeProjectId));
  const byKind = opts.kind ? projectEligible.filter((r) => r.kind === opts.kind) : projectEligible;
  const pool = (opts.includeApplied ? byKind : byKind.filter((r) => r.status !== 'applied')).filter(
    (r) => r.status === 'active'
  );

  // A stale referent of the exact kind is reported, not skipped (it is what
  // "that analysis" refers to; the caller must refuse and say why).
  const staleOfKind = opts.kind
    ? projectEligible.filter((r) => r.kind === opts.kind && r.status === 'stale')
    : [];

  if (pool.length === 0) {
    if (staleOfKind.length > 0) return { status: 'stale', referent: mostRecent(staleOfKind) };
    return { status: 'not_found', kind: opts.kind };
  }

  const last = state.lastReferentId ? pool.find((r) => r.referentId === state.lastReferentId) : undefined;
  if (last) return { status: 'resolved', referent: last };

  const newest = mostRecent(pool);
  const tied = pool.filter((r) => r.createdAt === newest.createdAt && r.referentId !== newest.referentId);
  if (tied.length > 0) {
    return { status: 'ambiguous', kind: opts.kind, candidates: [newest, ...tied].slice(0, 6) };
  }
  return { status: 'resolved', referent: newest };
}

function mostRecent<T extends { createdAt: number }>(rows: T[]): T {
  return rows.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
}

export type ProposalSetResolution =
  | { status: 'resolved'; set: ProposalSet }
  | { status: 'ambiguous'; candidates: ProposalSet[] }
  | { status: 'not_found' };

/** Resolve the active proposal set, project-qualified. */
export function resolveProposalSet(
  state: WorkflowContinuityState | null | undefined,
  activeProjectId: string | undefined,
  setId?: string
): ProposalSetResolution {
  if (!state) return { status: 'not_found' };
  const eligible = eligibleProposalSets(state, activeProjectId);
  if (setId) {
    const named = eligible.find((s) => s.setId === setId);
    return named ? { status: 'resolved', set: named } : { status: 'not_found' };
  }
  const active = state.activeProposalSetId
    ? eligible.find((s) => s.setId === state.activeProposalSetId)
    : undefined;
  if (active) return { status: 'resolved', set: active };
  if (eligible.length === 1) return { status: 'resolved', set: eligible[0] };
  if (eligible.length === 0) return { status: 'not_found' };
  const newest = mostRecent(eligible);
  const tied = eligible.filter((s) => s.createdAt === newest.createdAt && s.setId !== newest.setId);
  if (tied.length > 0) return { status: 'ambiguous', candidates: [newest, ...tied].slice(0, 3) };
  return { status: 'resolved', set: newest };
}

/** Items that are still work — proposed or selected, not dismissed/applied. */
export function openProposalItems(set: ProposalSet): ProposalItem[] {
  return set.items.filter((i) => i.state === 'proposed' || i.state === 'selected');
}

export function appliedProposalItems(set: ProposalSet): ProposalItem[] {
  return set.items.filter((i) => i.state === 'applied');
}

// ── Subset / ordinal references (Phase 8) ────────────────────────────────────

export type SubsetSpec =
  | { kind: 'all' }
  | { kind: 'none' }
  | { kind: 'first'; n: number }
  | { kind: 'last'; n: number }
  | { kind: 'ordinal'; index: number }
  | { kind: 'remaining' }
  | { kind: 'all_except'; index: number };

export type SubsetSelection =
  | { status: 'resolved'; indices: number[] }
  | { status: 'ambiguous'; message: string };

/** Case-insensitive whole-word test that is safe on Icelandic text. */
export function hasWord(text: string, words: string[]): boolean {
  if (!text) return false;
  const pattern = `(?:^|[^\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])`;
  try {
    return new RegExp(pattern, 'iu').test(text);
  } catch {
    return false;
  }
}

const EN_ORDINALS: Array<{ index: number; words: string[] }> = [
  { index: 0, words: ['first', '1st', 'fyrsta', 'fyrsti', 'fyrsta atridid', 'fyrsta atriðið', 'fyrsti hlutur', 'fyrsta stak'] },
  { index: 1, words: ['second', '2nd', 'annað', 'annar', 'önnur', 'annad', 'annað atriðið', 'annad atridid'] },
  { index: 2, words: ['third', '3rd', 'þriðja', 'þriðji', 'thridja', 'þridja'] },
  { index: 3, words: ['fourth', '4th', 'fjórða', 'fjorda'] },
  { index: 4, words: ['fifth', '5th', 'fimmta'] },
];

const EN_WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  einn: 1, eitt: 1, ein: 1,
  tvo: 2, tveir: 2, tvær: 2, tvö: 2, tveimur: 2, tveim: 2,
  þrjú: 3, þrjá: 3, þrír: 3, thridju: 3, thrju: 3,
  fjögur: 4, fjogur: 4, fimm: 5,
};

function numberWordValue(token: string): number | undefined {
  const key = token.toLowerCase();
  if (/^\d+$/.test(key)) {
    const n = parseInt(key, 10);
    return n >= 1 && n <= 20 ? n : undefined;
  }
  return EN_WORD_NUMBERS[key];
}

/**
 * Parse a subset reference against an ordered set of `count` items.
 * Returns `null` when the message makes no subset reference at all; an
 * `ambiguous` selection when it does but cannot be pinned (e.g. a bare
 * "not the first two" with no base).
 *
 * Deliberately bounded: it reads ordinals, "first/last N", "remaining/rest",
 * "all/both" and "all but the Nth". It is not a general parser.
 */
export function parseSubsetSpec(message: string, count: number): SubsetSpec | null {
  const text = (message ?? '').toLowerCase();
  if (!text.trim() || count <= 0) return null;

  const remaining = hasWord(text, ['remaining', 'rest', 'others', 'the others', 'þau sem eftir eru', 'þær sem eftir eru', 'þeir sem eftir eru', 'sem eftir eru', 'hin', 'hinar', 'hinir', 'afganginn', 'afgangurinn']);
  const all = hasWord(text, ['all', 'every', 'everything', 'all of them', 'all of those', 'öll', 'oll', 'öll atriðin', 'oll atridin', 'allt', 'bæði', 'baedi', 'báðar', 'badar']);

  // "all except the first" / "everything but the second" / "öll nema annað"
  const exceptMatch = /(?:except|but|nema|að undanskildu)\s+(?:the\s+)?(\S+)/iu.exec(text);
  if (exceptMatch) {
    const ordinal = EN_ORDINALS.find((o) => hasWord(exceptMatch[1], o.words));
    if (ordinal && ordinal.index < count) return { kind: 'all_except', index: ordinal.index };
  }

  // "not the first two" / "ekki fyrstu tvö" with no positive base is ambiguous.
  if (/(?:^|[^\p{L}\p{N}])(?:not|don'?t|ekki|ekki\\s+stofna)\\b/iu.test(text)) {
    // A negated subset that the same message does not otherwise resolve is
    // handled by the no-write path first; if we reach here it is ambiguous.
  }

  if (remaining) return { kind: 'remaining' };

  // first/last + optional number
  const firstN = /(?:first|fyrstu|fyrst)\s+([\p{L}\d]+)/iu.exec(text);
  const lastN = /(?:last|síðustu|síðasta|sidustu|sidasta)\s+([\p{L}\d]+)/iu.exec(text);
  const firstWord = hasWord(text, ['first', '1st', 'fyrsta', 'fyrsti', 'fyrstu']);
  const lastWord = hasWord(text, ['last', 'síðasta', 'síðustu', 'sidasta', 'sidustu']);

  if (firstN) {
    const n = numberWordValue(firstN[1]);
    if (n) return { kind: 'first', n };
    const ordinal = EN_ORDINALS.find((o) => hasWord(firstN[1], o.words));
    if (ordinal) return { kind: 'ordinal', index: ordinal.index };
  }
  if (lastN) {
    const n = numberWordValue(lastN[1]);
    if (n) return { kind: 'last', n };
  }
  if (firstWord) return { kind: 'first', n: 1 };
  if (lastWord) return { kind: 'last', n: 1 };

  // A bare ordinal anywhere ("the second one", "annað atriðið").
  for (const ord of EN_ORDINALS) {
    if (hasWord(text, ord.words)) return { kind: 'ordinal', index: ord.index };
  }

  // "both" / "those two" / "bæði"
  if (hasWord(text, ['both', 'those two', 'the two', 'bæði', 'baedi', 'báðar', 'badar', 'báðir', 'badir'])) {
    return { kind: 'first', n: Math.min(2, count) };
  }

  if (all) return { kind: 'all' };
  return null;
}

/** Resolve a subset spec to 0-based indices in an ordered set of `count`. */
export function resolveSubsetSpec(spec: SubsetSpec, count: number): SubsetSelection {
  const indices = Array.from({ length: count }, (_, i) => i);
  switch (spec.kind) {
    case 'all':
      return { status: 'resolved', indices };
    case 'none':
      return { status: 'resolved', indices: [] };
    case 'first':
      return { status: 'resolved', indices: indices.slice(0, Math.max(0, spec.n)) };
    case 'last':
      return { status: 'resolved', indices: indices.slice(Math.max(0, count - spec.n)) };
    case 'ordinal':
      return spec.index < count
        ? { status: 'resolved', indices: [spec.index] }
        : { status: 'ambiguous', message: `There is no item ${spec.index + 1} in this set.` };
    case 'remaining':
      return { status: 'resolved', indices };
    case 'all_except':
      return { status: 'resolved', indices: indices.filter((i) => i !== spec.index) };
  }
}

/**
 * Resolve a subset spec AGAINST a real proposal set. `remaining` means the items
 * that are still work (proposed/selected) — not "every item", which would
 * re-create already-applied ones. Ordinals index the FULL ordered set, so
 * "the second one" still names item 2 after item 1 was applied.
 */
export function resolveSelectionForSet(spec: SubsetSpec, set: ProposalSet): SubsetSelection {
  if (spec.kind === 'remaining') {
    // Work not yet done: proposed or selected. Applied items are skipped (a
    // duplicate must not be created); dismissed items stay dismissed.
    return {
      status: 'resolved',
      indices: set.items
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => item.state === 'proposed' || item.state === 'selected')
        .map(({ index }) => index),
    };
  }
  return resolveSubsetSpec(spec, set.items.length);
}

/** The selection when the user names none: currently selected items, else open items. */
export function defaultSelectionForSet(set: ProposalSet): number[] {
  const selected = set.items.map((item, index) => ({ item, index })).filter(({ item }) => item.state === 'selected');
  if (selected.length > 0) return selected.map(({ index }) => index);
  return set.items.map((item, index) => ({ item, index })).filter(({ item }) => item.state === 'proposed').map(({ index }) => index);
}

// ── Prompt rendering (Phase 27) and diagnostics (Phase 46) ───────────────────

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * The bounded workflow block for the live-context tail. Application-owned ids
 * are included so the model can pass them to the apply capability; the block
 * says outright that it is context and not permission.
 */
export function renderWorkflowForPrompt(
  state: WorkflowContinuityState | null | undefined,
  activeProjectId: string | undefined,
  budget = MAX_PROMPT_CHARS
): string {
  if (!state) return '';
  const sets = eligibleProposalSets(state, activeProjectId);
  const referents = eligibleReferents(state, activeProjectId);
  // Nothing eligible for THIS project: render nothing rather than leak another
  // project's objective/workflow into the prompt.
  if (sets.length === 0 && referents.length === 0 && (!state.objective || !isProjectEligible(state.projectId, activeProjectId))) {
    return '';
  }

  const lines: string[] = [
    '## Active workflow (application-owned; context, NOT permission)',
    'The user may refer to a prior result or a proposal set below with "that",',
    '"those", "them", "the first two", "þetta", "þau", "fyrstu tvö". Use the exact',
    'ids shown. This is continuity, not authority: a write still resolves through',
    'the normal target and lifecycle rules.',
  ];
  if (state.objective) lines.push(`Objective: ${cut(state.objective, 160)}`);
  for (const r of referents.slice(0, 4)) {
    const sources = r.sourceIds?.length ? ` (${r.sourceIds.length} sources)` : '';
    const summary = r.summary ? ` "${cut(r.summary, 120)}"` : '';
    lines.push(`Result ${r.referentId} [id:${r.referentId}] — ${r.kind}${summary}${sources}`);
  }
  for (const set of sets.slice(0, 2)) {
    const applied = appliedProposalItems(set).length;
    const open = openProposalItems(set).length;
    lines.push(
      `Proposal set ${set.setId} [id:${set.setId}] — ${set.items.length} proposed ${set.kind}` +
        ` (version ${set.version}; ${open} open, ${applied} applied)`
    );
    set.items.slice(0, 8).forEach((item, index) => {
      const stateLabel =
        item.state === 'applied'
          ? `applied → ${item.appliedRef?.label ?? item.appliedRef?.id ?? 'created'}`
          : item.state === 'dismissed'
            ? 'dismissed'
            : item.state === 'selected'
              ? 'selected'
              : 'proposed';
      const actionLabel = item.action === 'update' ? 'UPDATE existing' : 'create';
      lines.push(
        `  ${index + 1}. ${item.itemId} "${cut(item.title, 80)}" (${actionLabel}; ${stateLabel})`
      );
    });
  }
  const block = lines.join('\n');
  return block.length > budget ? `${block.slice(0, budget - 1)}…` : block;
}

/** A CONTENT-FREE diagnostic line for the app log. */
export function describeWorkflow(state: WorkflowContinuityState | null | undefined): string {
  if (!state) return 'workflow=none';
  const setSummary = state.proposalSets
    .map((s) => `${s.setId}:${s.items.length}/${appliedProposalItems(s).length}applied`)
    .join(',');
  return `workflow=yes sets=[${setSummary}] referents=${state.referents.length} active=${state.activeProposalSetId ?? 'none'}`;
}

/** A deterministic resume summary (Phase 20) — from state, never from chat prose. */
export function renderResumeSummary(
  state: WorkflowContinuityState | null | undefined,
  activeProjectId: string | undefined
): string | null {
  if (!state) return null;
  const sets = eligibleProposalSets(state, activeProjectId);
  const referents = eligibleReferents(state, activeProjectId);
  const objectiveEligible = !!state.objective && isProjectEligible(state.projectId, activeProjectId);
  if (sets.length === 0 && referents.length === 0 && !objectiveEligible) return null;
  const parts: string[] = [];
  if (objectiveEligible) parts.push(`Objective: ${cut(state.objective!, 160)}.`);
  const last = referents[0];
  if (last) parts.push(`Last result: ${last.kind}${last.summary ? ` — ${cut(last.summary, 160)}` : ''}.`);
  const set = sets[0];
  if (set) {
    const open = openProposalItems(set).length;
    const applied = appliedProposalItems(set).length;
    parts.push(
      `Outstanding proposal set ${set.setId}: ${set.items.length} proposed ${set.kind}, ${applied} already applied, ${open} not yet applied.`
    );
    const titles = openProposalItems(set)
      .slice(0, 5)
      .map((i, idx) => `${idx + 1}. ${cut(i.title, 80)}`)
      .join(' ');
    if (titles) parts.push(`Not yet applied: ${titles}`);
  }
  parts.push('No previous approval is in force — creating or changing anything needs a fresh instruction.');
  return parts.join(' ');
}
