/**
 * WHAT is on screen right now, and what does "this / that / these / the current
 * one" mean? — assembled from application state BEFORE inference, so the model
 * never has to guess a canonical id from conversation prose.
 *
 * Stage 2 (Atlas Runtime). This is the smallest normalized per-turn context
 * shape; it does not replace any existing context producer, it collects the
 * object signals the app already owns (an open row, an explicitly selected row,
 * the open Work Product, selected source material) into ONE deterministic
 * shape the runtime can resolve against.
 *
 * Safety contract, identical to every other `atlasRuntime` module:
 *
 *   • CONTEXT, never authority. Nothing here can authorise a write. Every write
 *     still resolves through `targetResolution.ts` / `resolveRegisterTarget`,
 *     is gated by the lifecycle authority and the write envelope, and is
 *     revalidated before mutation.
 *   • The MODEL cannot populate this shape. Only application state does.
 *   • Every object carries its KIND and, when project-owned, its project — so a
 *     referent can never leak across a project switch (`scopeTurnContext`).
 *   • A deleted/stale object is not recreated; resolving it against live rows
 *     fails as not-found, and the caller refuses.
 *   • The canonical id comes from application state; the model is given it as a
 *     HINT and may not invent one.
 *
 * Pure: no IPC, no store, no model. The store that feeds it lives in
 * `store/useAtlasContextStore.ts`; the wiring lives in `agentController`.
 */

import type { RegisterId } from './intent';

/**
 * The entity kinds Atlas can ground deterministically. This is deliberately the
 * set the application already has a canonical row for — never a kind invented to
 * make a phrase work.
 *
 * `decision` has no dedicated register page: a Decision is grounded when it is
 * the open Work Product of type `decision_summary`, which the resolver maps
 * below. `communication`/`document`/`image` are grounded as evidence.
 */
export type TurnEntityKind =
  | 'task'
  | 'rfi'
  | 'risk'
  | 'decision'
  | 'artifact'
  | 'changeOrder'
  | 'deliverable'
  | 'submittal'
  | 'transmittal'
  | 'procurement'
  | 'coordination'
  | 'note'
  | 'communication'
  | 'document'
  | 'image';

/** HOW the object became current. Drives precedence and the diagnostic log. */
export type TurnObjectSource = 'open' | 'selected';

export interface TurnObject {
  kind: TurnEntityKind;
  /** Canonical id from application state. The model never supplies this. */
  id: string;
  /** The project that owns the object, when it is project-scoped. */
  projectId?: string;
  /** Display title — untrusted text, used only for a human-readable hint. */
  title?: string;
  /** The open revision, for an artifact. */
  revision?: string;
  /** Artifact type, so a `decision_summary` can also answer as a decision. */
  artifactType?: string;
  source: TurnObjectSource;
}

export interface TurnEvidence {
  kind: 'document' | 'image' | 'communication';
  /** Canonical source/document/communication id. */
  id: string;
  projectId?: string;
  title?: string;
  modality?: string;
}

/** What the runtime assembles for one turn. Never durable, never authority. */
export interface TurnContext {
  /** The active project, if the surface has one. */
  projectId?: string;
  /** The object on screen, at most one per kind (an open row / open document). */
  currentObjects: TurnObject[];
  /** Explicitly selected rows, at most one per kind offered as a target. */
  selectedObjects: TurnObject[];
  /** Selected source material ("these" / "those"). */
  selectedEvidence: TurnEvidence[];
}

/** The raw, project-unfiltered state a store/UI publishes. */
export interface RawTurnContextState {
  currentObjects: TurnObject[];
  selectedObjects: TurnObject[];
  selectedEvidence: TurnEvidence[];
}

export const EMPTY_RAW_TURN_CONTEXT: RawTurnContextState = {
  currentObjects: [],
  selectedObjects: [],
  selectedEvidence: [],
};

// ── Register ↔ kind ──────────────────────────────────────────────────────────

/**
 * Which registers map onto a groundable kind. A register with no kind here (a
 * project, a reminder…) simply cannot be grounded by this module — the model
 * names it instead, exactly as before Stage 2.
 */
export const REGISTER_KINDS: Partial<Record<RegisterId, TurnEntityKind>> = {
  task: 'task',
  rfi: 'rfi',
  risk: 'risk',
  artifact: 'artifact',
  changeOrder: 'changeOrder',
  deliverable: 'deliverable',
  submittal: 'submittal',
  transmittal: 'transmittal',
  procurement: 'procurement',
  coordination: 'coordination',
  note: 'note',
  email: 'communication',
};

/**
 * The single kind a turn's registers imply, when they imply exactly one. A
 * compound request ("close RFI-004 and make a task") returns undefined — the
 * app must not pick one kind and silently ignore the other.
 */
export function kindForRegisters(registers: Iterable<RegisterId>): TurnEntityKind | undefined {
  const kinds = new Set<TurnEntityKind>();
  for (const r of registers) {
    const k = REGISTER_KINDS[r];
    if (k) kinds.add(k);
  }
  return kinds.size === 1 ? [...kinds][0] : undefined;
}

// ── Project scoping (project-switch safety) ──────────────────────────────────

/**
 * Is this object eligible while `activeProjectId` is the project on screen?
 *
 * FAIL CLOSED. A project-owned object is eligible ONLY when the active project
 * is known AND matches it:
 *
 *   • a different active project → not eligible (Risk A cannot stay authoritative
 *     in Project B — the project-switch guarantee);
 *   • NO active project → not eligible either. "No project" is not permission to
 *     ground any project's row: without a known active project there is no
 *     authority to write a project-owned row, so it is discarded rather than
 *     treated as a wildcard. (A project-less object — rare — is safe anywhere.)
 *
 * The previous behaviour returned `true` whenever the active project was
 * undefined, which let a global-chat turn target a row left current by a
 * previously-visited register page.
 */
export function isProjectEligible(
  objectProjectId: string | undefined,
  activeProjectId: string | undefined
): boolean {
  if (!objectProjectId) return true;
  if (!activeProjectId) return false;
  return objectProjectId === activeProjectId;
}

/**
 * Keep at most one OPEN object per kind, the LAST published winning (most
 * recently opened). Only current objects collapse this way: an open object is
 * singular by nature, whereas SELECTED objects must keep their multiplicity so
 * two selected rows of one kind are visibly ambiguous rather than silently
 * reduced to whichever came last.
 */
function dedupeByKind(objects: TurnObject[]): TurnObject[] {
  const byKind = new Map<TurnEntityKind, TurnObject>();
  for (const o of objects) byKind.set(o.kind, o);
  return [...byKind.values()];
}

/** Distinguish objects by identity, so a duplicated entry is not a second candidate. */
function dedupeByIdentity(objects: TurnObject[]): TurnObject[] {
  const seen = new Set<string>();
  const out: TurnObject[] = [];
  for (const o of objects) {
    const key = `${o.kind}|${o.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(o);
  }
  return out;
}

/**
 * Filter raw published state to the active project. This is the one place a
 * cross-project referent is discarded, so no resolver downstream has to reason
 * about it independently.
 */
export function scopeTurnContext(
  raw: RawTurnContextState,
  activeProjectId: string | undefined
): TurnContext {
  const keep = (pid: string | undefined) => isProjectEligible(pid, activeProjectId);
  return {
    projectId: activeProjectId,
    currentObjects: dedupeByKind(raw.currentObjects.filter((o) => keep(o.projectId))),
    selectedObjects: raw.selectedObjects.filter((o) => keep(o.projectId)),
    selectedEvidence: raw.selectedEvidence.filter((e) => keep(e.projectId)),
  };
}

// ── Resolution ───────────────────────────────────────────────────────────────

export type ObjectResolutionSource = 'open' | 'selected' | 'current_artifact';

export type ObjectResolution =
  | { status: 'resolved'; object: TurnObject; resolutionSource: ObjectResolutionSource }
  | { status: 'ambiguous'; kind?: TurnEntityKind; candidates: TurnObject[]; message: string }
  | { status: 'not_found'; kind?: TurnEntityKind; message: string };

/** The open document, given to `buildTurnContext` from the surface. */
export interface CurrentArtifactInput {
  id: string;
  projectId?: string;
  title?: string;
  type?: string;
  revision?: string;
}

/**
 * Map the open Work Product onto object(s). A `decision_summary` artifact is
 * BOTH an artifact and a decision — the only place a Decision is grounded today,
 * because the app has no dedicated decision register page.
 */
export function artifactToObjects(artifact: CurrentArtifactInput): TurnObject[] {
  const base: TurnObject = {
    kind: 'artifact',
    id: artifact.id,
    projectId: artifact.projectId,
    title: artifact.title,
    revision: artifact.revision,
    artifactType: artifact.type,
    source: 'open',
  };
  if (artifact.type === 'decision_summary') {
    return [base, { ...base, kind: 'decision' }];
  }
  return [base];
}

/**
 * Resolve "this / that / the current one" for a requested kind.
 *
 * PRECEDENCE (the Stage-2 contract), highest first:
 *   1. the object OPEN on screen of the requested kind;
 *   2. the explicitly SELECTED object of the requested kind, when exactly one;
 *   3. otherwise not-found / ambiguous — never a guess, never a model id.
 *
 * With no requested kind ("update this."), every open/selected object is a
 * candidate: exactly one distinct object resolves, more than one is ambiguous
 * (the app supplies the candidates and the model asks which).
 */
export function resolveTurnObject(
  context: TurnContext,
  opts: { kind?: TurnEntityKind } = {}
): ObjectResolution {
  const requested = opts.kind;

  if (requested) {
    const open = context.currentObjects.filter((o) => o.kind === requested);
    if (open.length === 1) {
      return { status: 'resolved', object: open[0], resolutionSource: 'open' };
    }
    if (open.length > 1) {
      return {
        status: 'ambiguous',
        kind: requested,
        candidates: open,
        message: `More than one ${requested} is open. Which one?`,
      };
    }
    const selected = context.selectedObjects.filter((o) => o.kind === requested);
    if (selected.length === 1) {
      return { status: 'resolved', object: selected[0], resolutionSource: 'selected' };
    }
    if (selected.length > 1) {
      return {
        status: 'ambiguous',
        kind: requested,
        candidates: selected,
        message: `More than one ${requested} is selected. Which one?`,
      };
    }
    return {
      status: 'not_found',
      kind: requested,
      message:
        `There is no open or selected ${requested} for "this" to refer to. ` +
        'Ask the user which one, or have them open or select it — do not invent an id.',
    };
  }

  // No kind named: every distinct open/selected object is a candidate.
  const pool = dedupeByIdentity([...context.currentObjects, ...context.selectedObjects]);
  if (pool.length === 0) {
    return {
      status: 'not_found',
      message:
        'Nothing is open or selected for "this" to refer to. Ask the user which item they mean — do not invent an id.',
    };
  }
  if (pool.length === 1) {
    return {
      status: 'resolved',
      object: pool[0],
      resolutionSource: pool[0].source === 'selected' ? 'selected' : 'open',
    };
  }
  return {
    status: 'ambiguous',
    candidates: pool,
    message:
      'Several items are open or selected, so "this" is ambiguous. Ask the user which one they mean.',
  };
}

/**
 * Assemble the turn's context from application state. PURE and side-effect
 * free: the caller reads the store and the surface options, this combines them
 * and filters to the active project.
 *
 * The surface's open document (already resolved to a canonical id by the
 * Notebook/global-chat plumbing) is authoritative over any store copy of the
 * same kind — it is the object literally on screen.
 */
export function buildTurnContext(input: {
  activeProjectId?: string;
  raw?: RawTurnContextState;
  artifact?: CurrentArtifactInput;
  /** The Notebook documents this turn put in front of the model. */
  sourceDocuments?: Array<{ id?: string; name?: string; type?: string }>;
}): TurnContext {
  const raw = input.raw ?? EMPTY_RAW_TURN_CONTEXT;
  const scoped = scopeTurnContext(raw, input.activeProjectId);

  const currentObjects = [...scoped.currentObjects];
  if (input.artifact?.id) {
    const artifactObjects = artifactToObjects(input.artifact).filter((o) =>
      isProjectEligible(o.projectId, input.activeProjectId)
    );
    for (const o of artifactObjects) {
      const idx = currentObjects.findIndex((c) => c.kind === o.kind);
      if (idx >= 0) currentObjects.splice(idx, 1);
      currentObjects.push(o);
    }
  }

  const selectedEvidence = [...scoped.selectedEvidence];
  for (const doc of input.sourceDocuments ?? []) {
    if (!doc?.id) continue;
    const id = doc.id;
    if (selectedEvidence.some((e) => e.id === id)) continue;
    const type = typeof doc.type === 'string' ? doc.type : '';
    // `isImageDocument` accepts "image" or "image/*"; kept local so this module
    // stays pure (no renderer/tauri imports). A non-image is a document.
    const isImage = type === 'image' || type.startsWith('image/');
    selectedEvidence.push({
      kind: isImage ? 'image' : 'document',
      id,
      title: doc.name,
      modality: type || undefined,
    });
  }

  return {
    projectId: input.activeProjectId,
    currentObjects: dedupeByKind(currentObjects),
    selectedObjects: scoped.selectedObjects,
    selectedEvidence,
  };
}

/** All kinds present in a context, open first then selected. */
export function groundedKinds(context: TurnContext): TurnEntityKind[] {
  const seen = new Set<TurnEntityKind>();
  for (const o of [...context.currentObjects, ...context.selectedObjects]) seen.add(o.kind);
  return [...seen];
}

/**
 * One unambiguous object per kind, open beating selected — the shape handed to
 * the executor as an application-grounded target hint. A kind with two
 * candidates for the same id collapses to one; a kind genuinely ambiguous
 * (two different selected rows) is omitted so the executor refuses instead of
 * picking one.
 */
export function groundedObjects(context: TurnContext): TurnObject[] {
  const out: TurnObject[] = [];
  for (const kind of groundedKinds(context)) {
    const r = resolveTurnObject(context, { kind });
    if (r.status === 'resolved') out.push(r.object);
  }
  return out;
}

// ── Selected evidence ("these" / "those") ────────────────────────────────────

export function resolveSelectedEvidence(
  context: TurnContext,
  opts: { kind?: TurnEvidence['kind'] } = {}
): TurnEvidence[] {
  if (!opts.kind) return context.selectedEvidence;
  return context.selectedEvidence.filter((e) => e.kind === opts.kind);
}

// ── Prompt rendering (bounded, privacy-safe) ─────────────────────────────────

const MAX_LABEL = 80;

function label(obj: TurnObject): string {
  const t = (obj.title ?? '').trim();
  if (!t) return '';
  const cut = t.length > MAX_LABEL ? `${t.slice(0, MAX_LABEL)}…` : t;
  return ` "${cut}"`;
}

/**
 * Render the grounded current object(s) for the live-context tail. Framed the
 * same way `renderPreflight` is: what the app already resolved, to be used
 * verbatim, and explicitly NOT license to invent or reuse an id.
 *
 * Returns '' when nothing is grounded — the common case, which must cost
 * nothing in the prompt.
 */
export function renderTurnContextForPrompt(context: TurnContext): string {
  const lines: string[] = [];
  for (const o of context.currentObjects) {
    lines.push(`- open ${o.kind}${label(o)} (id: ${o.id})`);
  }
  for (const o of context.selectedObjects) {
    lines.push(`- selected ${o.kind}${label(o)} (id: ${o.id})`);
  }
  const evidence = context.selectedEvidence;
  const sections: string[] = [];
  if (lines.length > 0) {
    sections.push(
      [
        '## Current object on screen',
        'When the user says "this", "that", "the current one", "þetta", "þessa" or',
        'similar, they mean the object below — the app resolved it from application',
        'state, not from your guess. Use its exact id when your action targets it.',
        'If the request targets a DIFFERENT row, name that row; do NOT reuse this id',
        'for something else, and do NOT invent an id.',
        '',
        ...lines,
      ].join('\n')
    );
  }
  if (evidence.length > 0) {
    const ev = evidence
      .slice(0, 20)
      .map((e) => `- ${e.kind}${e.title ? ` "${e.title.slice(0, MAX_LABEL)}"` : ''} (id: ${e.id})`);
    sections.push(
      [
        '## Selected evidence',
        'When the user says "these", "those", "þessar", "þessi gögn", they mean the',
        'selected sources below. Use their ids; never a filename the model wrote.',
        '',
        ...ev,
      ].join('\n')
    );
  }
  return sections.join('\n\n');
}

/**
 * A CONTENT-FREE diagnostic line for the app log: kinds, provenance and the
 * resolution outcome — never a title, a body, an image or an id.
 */
export function describeTurnContext(context: TurnContext): string {
  const parts: string[] = [];
  parts.push(
    `open=[${context.currentObjects.map((o) => o.kind).join(',')}]`
  );
  parts.push(`selected=[${context.selectedObjects.map((o) => o.kind).join(',')}]`);
  parts.push(`evidence=${context.selectedEvidence.length}`);
  parts.push(`project=${context.projectId ? 'yes' : 'none'}`);
  return parts.join(' ');
}
