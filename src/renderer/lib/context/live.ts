/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7: THE LIVE CONTEXT-CANDIDATE SEAM.
 *
 * Producers PRODUCE candidates. `ContextBundle` DECIDES what enters model
 * context (scope → profile → dedupe → priority → budget → render). Prompt
 * builders stop re-implementing memory/scope/budget policy.
 *
 * This module is PURE: no IPC, no stores, no model. The async side that reads
 * the source systems lives in `liveGather.ts`, so the mapping rules here are
 * unit-testable exactly as the architecture requires (§15, §30).
 *
 * WHAT IT IS NOT
 *
 *   • It does not classify Stage-5 evidence — provenance is copied from the
 *     producer that already owns it.
 *   • It does not invent currentness; unknown stays unknown.
 *   • It does not persist, cache or store a bundle: lifetime is one prompt build.
 *   • It does not add `living_brief`, `digest`, `project_state`, `minni` or
 *     `memory` as candidate kinds (Correction 1). Those map into an existing
 *     kind or stay outside the bundle.
 */

import type { EntityRelation } from '../communications/types';
import { assertionsToContextCandidates } from '../assertions/contextCandidate';
import type { ProjectMemoryAssertion } from '../assertions/types';
import type {
  ContextCandidate,
  ContextCandidateScope,
  ContextProvenance,
  ContextProfileId,
  ContextRuntime,
} from './types';
import { buildContextBundle } from './assemble';
import { LOCAL_CONTEXT_BUNDLE_CAP, CLOUD_CONTEXT_BUNDLE_CAP } from './budget';
import { renderCandidate } from './render';

/**
 * Provenance templates. A producer names its OWN trusted semantics; nothing is
 * remapped to a convenient default (Step 40).
 */
const APP_STATE_PROVENANCE: ContextProvenance = {
  sourceClass: 'application_state',
  evidenceBasis: 'canonical_application_state',
  epistemic: 'confirmed',
  currentness: 'current',
};

const APP_STATE_OBSERVED_PROVENANCE: ContextProvenance = {
  ...APP_STATE_PROVENANCE,
  epistemic: 'observed',
};

/** A pointer/row that came from the correspondence ledger or a register. */
const REPORTED_PROVENANCE: ContextProvenance = {
  sourceClass: 'project_evidence',
  evidenceBasis: 'reported_information',
  epistemic: 'observed',
  currentness: 'unknown',
};

/** The conversation's own continuity material. Never project truth. */
const CONTINUITY_PROVENANCE: ContextProvenance = {
  sourceClass: 'conversation',
  evidenceBasis: 'reported_information',
  epistemic: 'unknown',
  currentness: 'unknown',
};

/**
 * The ROLLING CONVERSATION SUMMARY (`historySummary`) is produced by an LLM
 * summariser, so its SEMANTICS are model narrative even though its FUNCTIONAL
 * role is continuity. Kind and source provenance are separate axes
 * (Correction 1): it stays `conversation_continuity`, but it is classified as
 * what it is. `manifestEligible` is false — generated summary prose is never
 * project evidence — and `modelGenerated` gates it out of every profile that
 * forbids generated narrative (chat cloud/local, loop, artifact,
 * communication analysis). Only the notebook profile admits it.
 */
export const HISTORY_SUMMARY_PROVENANCE: ContextProvenance = {
  sourceClass: 'model_narrative',
  evidenceBasis: 'model_interpretation',
  epistemic: 'inferred',
  currentness: 'unknown',
};

const WORK_PRODUCT_PROVENANCE: ContextProvenance = {
  sourceClass: 'work_product',
  evidenceBasis: 'authored_work_product',
  epistemic: 'confirmed',
  currentness: 'current',
};

/** A canonical-state part: one deterministic fact about the effective project. */
export interface CanonicalStatePart {
  /** Stable, app-owned identity. */
  id: string;
  body: string;
  sourceId?: string | null;
  priority?: number;
  scope?: ContextCandidateScope;
  projectId?: string | null;
  conversationId?: string | null;
}

/** A project-evidence part: a pointer/row of already-classified evidence. */
export interface ProjectEvidencePart {
  id: string;
  body: string;
  sourceId?: string | null;
  priority?: number;
  relation?: EntityRelation;
  scope?: ContextCandidateScope;
  projectId?: string | null;
  /** Overrides the reported default when the producer holds better semantics. */
  provenance?: ContextProvenance;
  manifestEligible?: boolean;
  modelGenerated?: boolean;
  origin?: string;
}

export interface OpenLoopPart {
  id: string;
  body: string;
  sourceId?: string | null;
  priority?: number;
  provenance?: ContextProvenance;
  projectId?: string | null;
}

export interface ContinuityPart {
  id: string;
  body: string;
  conversationId: string;
  projectId?: string | null;
  sourceId?: string | null;
  priority?: number;
  provenance?: ContextProvenance;
  /** True when this continuity material IS model-generated (e.g. the rolling summary). */
  modelGenerated?: boolean;
  /** Whether this continuity material may become a provenance entry elsewhere. */
  manifestEligible?: boolean;
}

export interface WorkProductPart {
  id: string;
  body: string;
  sourceId?: string | null;
  sourceRevision?: string | null;
  priority?: number;
  projectId?: string | null;
}

export interface CurrentObjectPart {
  id: string;
  body: string;
  sourceId?: string | null;
  priority?: number;
  projectId?: string | null;
}

export interface WorkingSetPart {
  id: string;
  body: string;
  projectId?: string | null;
  priority?: number;
}

function base(
  kind: ContextCandidate['kind'],
  provenance: ContextProvenance,
  part: {
    id: string;
    body: string;
    sourceId?: string | null;
    priority?: number;
    scope?: ContextCandidateScope;
    projectId?: string | null;
    conversationId?: string | null;
    dedupeKey?: string | null;
    manifestEligible?: boolean;
    relation?: EntityRelation;
    modelGenerated?: boolean;
    origin?: string;
  }
): ContextCandidate {
  return {
    id: part.id,
    kind,
    scope: part.scope ?? 'project',
    projectId: part.scope === 'global' ? null : part.projectId ?? null,
    ...(part.scope === 'conversation' ? { conversationId: part.conversationId ?? null } : {}),
    sourceId: part.sourceId ?? null,
    body: part.body,
    ...(part.priority !== undefined ? { priority: part.priority } : {}),
    ...(part.dedupeKey !== undefined ? { dedupeKey: part.dedupeKey } : {}),
    ...(part.manifestEligible !== undefined ? { manifestEligible: part.manifestEligible } : {}),
    ...(part.relation !== undefined ? { relation: part.relation } : {}),
    ...(part.modelGenerated !== undefined ? { modelGenerated: part.modelGenerated } : {}),
    ...(part.origin !== undefined ? { origin: part.origin } : {}),
    provenance,
  };
}

// ── Producers ────────────────────────────────────────────────────────────────

/** `canonical_state` — deterministic, application-owned facts. */
export function canonicalStateCandidates(parts: readonly CanonicalStatePart[]): ContextCandidate[] {
  return parts
    .filter((p) => p.id && p.body.trim())
    .map((p) => base('canonical_state', APP_STATE_PROVENANCE, p));
}

/** `project_evidence` — already-classified evidence pointers/rows. */
export function projectEvidenceCandidates(parts: readonly ProjectEvidencePart[]): ContextCandidate[] {
  return parts
    .filter((p) => p.id && p.body.trim())
    .map((p) =>
      base('project_evidence', p.provenance ?? REPORTED_PROVENANCE, {
        ...p,
        scope: p.scope ?? 'project',
        projectId: p.projectId ?? null,
      })
    );
}

/**
 * `durable_user_memory` — active assertion rows only. Retracted rows are never
 * candidates; superseded rows are history. The assertion's own four axes are
 * preserved by `assertionToContextCandidate` (Phase 3).
 */
export function durableUserMemoryCandidates(
  assertions: readonly ProjectMemoryAssertion[],
  options: { includeSuperseded?: boolean } = {}
): ContextCandidate[] {
  // The ONE authoritative mapping lives in Phase 3 (`assertions/contextCandidate`):
  // it preserves the assertion row's four Stage-5 axes and drops retracted rows.
  return assertionsToContextCandidates(assertions, {
    includeSuperseded: options.includeSuperseded ?? false,
  });
}

/** `open_loop` — the canonical unresolved-obligation rows, never a paraphrase. */
export function openLoopCandidates(parts: readonly OpenLoopPart[]): ContextCandidate[] {
  return parts
    .filter((p) => p.id && p.body.trim())
    .map((p) =>
      base('open_loop', p.provenance ?? REPORTED_PROVENANCE, {
        ...p,
        scope: p.projectId ? 'project' : 'global',
        projectId: p.projectId ?? null,
      })
    );
}

/** `conversation_continuity` — bounded, conversation-scoped only. */
export function conversationContinuityCandidates(parts: readonly ContinuityPart[]): ContextCandidate[] {
  return parts
    .filter((p) => p.id && p.body.trim() && p.conversationId)
    .map((p) =>
      base('conversation_continuity', p.provenance ?? CONTINUITY_PROVENANCE, {
        id: p.id,
        body: p.body,
        sourceId: p.sourceId ?? null,
        priority: p.priority,
        scope: 'conversation',
        conversationId: p.conversationId,
        projectId: p.projectId ?? null,
        modelGenerated: p.modelGenerated,
        manifestEligible: p.manifestEligible,
      })
    );
}

/** `work_product_ref` — stable authored/revisioned work products, by reference. */
export function workProductRefCandidates(parts: readonly WorkProductPart[]): ContextCandidate[] {
  return parts
    .filter((p) => p.id && p.body.trim())
    .map((p) =>
      base('work_product_ref', WORK_PRODUCT_PROVENANCE, {
        ...p,
        scope: p.projectId ? 'project' : 'global',
        projectId: p.projectId ?? null,
      })
    );
}

/** `current_object` — the item the turn is about (open row/document, selection). */
export function currentObjectCandidates(parts: readonly CurrentObjectPart[]): ContextCandidate[] {
  return parts
    .filter((p) => p.id && p.body.trim())
    .map((p) =>
      base('current_object', APP_STATE_PROVENANCE, {
        ...p,
        scope: p.projectId ? 'project' : 'global',
        projectId: p.projectId ?? null,
      })
    );
}

/** `working_set` — ids already looked up, already project-stamped. */
export function workingSetCandidates(parts: readonly WorkingSetPart[]): ContextCandidate[] {
  return parts
    .filter((p) => p.id && p.body.trim())
    .map((p) =>
      base('working_set', APP_STATE_OBSERVED_PROVENANCE, {
        ...p,
        scope: p.projectId ? 'project' : 'global',
        projectId: p.projectId ?? null,
      })
    );
}

// ── The live source set ──────────────────────────────────────────────────────

export interface LiveContextSources {
  canonical?: readonly CanonicalStatePart[];
  evidence?: readonly ProjectEvidencePart[];
  assertions?: readonly ProjectMemoryAssertion[];
  openLoops?: readonly OpenLoopPart[];
  continuity?: readonly ContinuityPart[];
  workProducts?: readonly WorkProductPart[];
  currentObject?: readonly CurrentObjectPart[];
  workingSet?: readonly WorkingSetPart[];
}

export interface AssembleLiveContextInput {
  profile: ContextProfileId;
  projectId?: string | null;
  conversationId?: string | null;
  sources: LiveContextSources;
}

/**
 * PRODUCERS PRODUCE CANDIDATES. This is the ONE production entrypoint that
 * turns every source system's data into the typed candidate set for a profile.
 * It performs NO filtering: scope/profile/dedupe/budget belong to the bundle.
 */
export function assembleLiveContextCandidates(input: AssembleLiveContextInput): ContextCandidate[] {
  const s = input.sources;
  return [
    ...canonicalStateCandidates(s.canonical ?? []),
    ...projectEvidenceCandidates(s.evidence ?? []),
    ...durableUserMemoryCandidates(s.assertions ?? []),
    ...openLoopCandidates(s.openLoops ?? []),
    ...conversationContinuityCandidates(s.continuity ?? []),
    ...workProductRefCandidates(s.workProducts ?? []),
    ...currentObjectCandidates(s.currentObject ?? []),
    ...workingSetCandidates(s.workingSet ?? []),
  ];
}

export interface BuildLiveContextBundleInput extends AssembleLiveContextInput {
  runtime?: ContextRuntime;
}

/**
 * Per-kind body limits (code points) that leave room for the frozen render
 * grammar inside the category ceiling. A rendered line is
 * `overhead(kind, semantics) + body + [id:…]`; if the body is unbounded the
 * whole candidate is dropped by the ceiling instead of being trimmed, so the
 * producer bounds it. Values are chosen so the WORST-CASE overhead still fits.
 */
const LOCAL_BODY_LIMIT: Readonly<Record<string, number>> = {
  current_object: 55,
  working_set: 60,
  canonical_state: 150,
  project_evidence: 110,
  durable_user_memory: 40,
  open_loop: 20,
  conversation_continuity: 35,
  // work_product_ref cannot fit its 100-char local ceiling with any body.
  work_product_ref: 0,
};

const CLOUD_BODY_LIMIT: Readonly<Record<string, number>> = {
  current_object: 220,
  working_set: 250,
  canonical_state: 400,
  project_evidence: 400,
  durable_user_memory: 300,
  open_loop: 220,
  conversation_continuity: 250,
  work_product_ref: 150,
};

/**
 * Code-point-safe body clip. NEVER used to re-encode — the frozen renderer owns
 * encoding; this only bounds length so a candidate is trimmed rather than
 * dropped. A surrogate pair is never split.
 */
export function clipBody(value: string, max: number): string {
  const flat = String(value ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
  const points = Array.from(flat);
  if (points.length <= max) return flat;
  return `${points.slice(0, Math.max(0, max - 1)).join('')}…`;
}

/** Bound every candidate's body to the runtime's per-kind limit. */
export function clipCandidates(
  candidates: readonly ContextCandidate[],
  runtime: ContextRuntime
): ContextCandidate[] {
  const limits = runtime === 'local' ? LOCAL_BODY_LIMIT : CLOUD_BODY_LIMIT;
  const out: ContextCandidate[] = [];
  for (const candidate of candidates) {
    const limit = limits[candidate.kind];
    if (limit === undefined) {
      out.push(candidate);
      continue;
    }
    if (limit <= 0) continue; // cannot render within its ceiling
    out.push(
      limit >= candidate.body.length ? candidate : { ...candidate, body: clipBody(candidate.body, limit) }
    );
  }
  return out;
}

/** Resolve the runtime a bundle will use (profile default or explicit override). */
export function liveContextRuntime(profile: ContextProfileId, override?: ContextRuntime): ContextRuntime {
  return override ?? (profile === 'chat_local' || profile === 'loop' ? 'local' : 'cloud');
}

/**
 * The production seam: candidates → the ONE frozen `buildContextBundle` pipeline
 * (scope → profile → dedupe → priority → budget → render). Transient; never
 * persisted or cached here.
 */
export function buildLiveContextBundle(input: BuildLiveContextBundleInput) {
  const runtime = liveContextRuntime(input.profile, input.runtime);
  const candidates = clipCandidates(assembleLiveContextCandidates(input), runtime);
  return buildContextBundle({
    profile: input.profile,
    projectId: input.projectId ?? null,
    conversationId: input.conversationId ?? null,
    runtime,
    candidates,
  });
}

/** The ONE model-visible block: exactly the frozen renderer's output. */
export function renderLiveContextBlock(bundle: { text: string }): string {
  return bundle.text.trim();
}

/** Content-free diagnostics for the app log — counts and caps, never a body. */
export function describeLiveContextBundle(bundle: {
  diagnostics: {
    profile: ContextProfileId;
    runtime: ContextRuntime;
    capChars: number;
    usedChars: number;
    candidateTotal: number;
    includedTotal: number;
    droppedTotal: number;
    dedupedTotal: number;
    overflowPrevented: boolean;
  };
}): string {
  const d = bundle.diagnostics;
  return (
    `[ContextBundle] profile=${d.profile} runtime=${d.runtime} ` +
    `used=${d.usedChars}/${d.capChars} candidates=${d.candidateTotal} ` +
    `included=${d.includedTotal} dropped=${d.droppedTotal} deduped=${d.dedupedTotal}` +
    (d.overflowPrevented ? ' overflow=true' : '')
  );
}

/** The frozen hard cap for a bundle — the single source the tests assert. */
export function liveContextCap(runtime: ContextRuntime): number {
  return runtime === 'local' ? LOCAL_CONTEXT_BUNDLE_CAP : CLOUD_CONTEXT_BUNDLE_CAP;
}

/** Re-exported so a caller can render one candidate the same way the bundle does. */
export { renderCandidate };

// ── Turn context → current_object / project_evidence ─────────────────────────

/**
 * Map the app-resolved turn context (open/selected rows, selected source
 * material) into `current_object` and `project_evidence` parts. The ids are
 * application-owned; a foreign object was already scoped out by
 * `buildTurnContext`, and the bundle's scope filter is the second guard.
 */
export function turnContextSources(
  turnContext: import('../atlasRuntime/turnContext').TurnContext | undefined,
  projectId: string | null
): Pick<LiveContextSources, 'currentObject' | 'evidence'> {
  if (!turnContext) return {};
  const label = (title: string | undefined) =>
    title && title.trim() ? ` "${title.trim().slice(0, 80)}"` : '';
  const currentObject = [
    ...turnContext.currentObjects.map((o) => ({
      id: `current-${o.kind}-${o.id}`,
      body: `open ${o.kind}${label(o.title)}`,
      sourceId: o.id,
      projectId: o.projectId ?? projectId ?? null,
      priority: 80,
    })),
    ...turnContext.selectedObjects.map((o) => ({
      id: `selected-${o.kind}-${o.id}`,
      body: `selected ${o.kind}${label(o.title)}`,
      sourceId: o.id,
      projectId: o.projectId ?? projectId ?? null,
      priority: 70,
    })),
  ];
  const evidence = turnContext.selectedEvidence.map((e) => ({
    id: e.id,
    body: `${e.kind}${label(e.title)}`,
    sourceId: e.id,
    projectId: e.projectId ?? projectId ?? null,
    priority: 65,
  }));
  return { currentObject, evidence };
}

// ── Bounded text helpers used by the gatherers ───────────────────────────────

/**
 * Split a multi-line snapshot into candidates whose rendered line stays under
 * the per-kind ceiling. A 2 KB blob would be dropped entirely by a 300-char
 * ceiling, so it is packed into bounded parts instead.
 */
export function chunkCanonicalSnapshot(text: string, projectId: string | null, max = 150): CanonicalStatePart[] {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const parts: CanonicalStatePart[] = [];
  let buffer = '';
  let index = 0;
  const flush = () => {
    if (!buffer) return;
    parts.push({
      id: `state-${index}`,
      body: buffer,
      sourceId: null,
      projectId,
      priority: 100 - index,
    });
    index += 1;
    buffer = '';
  };
  for (const line of lines) {
    if (buffer && buffer.length + 1 + line.length > max) flush();
    buffer = buffer ? `${buffer} ${line}` : line;
  }
  flush();
  return parts;
}
