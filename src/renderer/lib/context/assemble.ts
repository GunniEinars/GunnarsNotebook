/**
 * ATLAS RUNTIME STAGE 6 — CONTEXTBUNDLE ASSEMBLY.
 *
 * The one pure pipeline (§15, §9):
 *
 *   validate → scope → profile → dedupe → order → budget → render
 *
 * It owns scope, selection, dedupe, budget and rendering and NOTHING else. No
 * persistence, no IPC, no database read, no producer coordination. Callers hand
 * it typed candidates (already references) and it returns the transient bundle.
 *
 * Invalid candidates are REFUSED from the bundle with a bounded diagnostic —
 * never silently reinterpreted. In particular a `project` candidate without a
 * project id is not "upgraded" to global, and an invalid provenance enum is not
 * coerced to `unknown`.
 */

import { ENTITY_RELATIONS } from '../communications/types';
import { EVIDENCE_EPISTEMIC_STATES } from '../evidence/types';
import { parseCurrentness, parseEvidenceBasis, parseSourceClass } from '../evidence/vocabulary';
import { budgetFor, planContextBudget, type BudgetEntry } from './budget';
import { dedupeCandidates, orderCandidates } from './dedupe';
import { profileAllowsCandidate, profileOf } from './profiles';
import { renderCandidate } from './render';
import { filterByScope } from './scope';
import {
  CONTEXT_CANDIDATE_KINDS,
  CONTEXT_CANDIDATE_SCOPES,
  type ContextBundle,
  type ContextBundleDiagnostics,
  type ContextCandidate,
  type ContextProfileId,
  type ContextRuntime,
} from './types';

export interface BuildContextBundleInput {
  profile: ContextProfileId;
  candidates: readonly ContextCandidate[];
  /** The one effective project id for this turn. */
  projectId?: string | null;
  /** The current conversation id, when the surface has one. */
  conversationId?: string | null;
  /** Override the profile's default runtime (local vs cloud caps). */
  runtime?: ContextRuntime;
}

export type CandidateRejectionReason =
  | 'not_an_object'
  | 'missing_id'
  | 'invalid_id'
  | 'missing_kind'
  | 'unknown_kind'
  | 'invalid_scope'
  | 'missing_project_id'
  | 'missing_conversation_id'
  | 'invalid_body'
  | 'malformed_dedupe_key'
  | 'invalid_provenance'
  | 'invalid_relation';

export interface CandidateRejection {
  index: number;
  reason: CandidateRejectionReason;
}

export interface ValidatedCandidates {
  valid: ContextCandidate[];
  rejected: CandidateRejection[];
}

function nonEmpty(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

function memberOf(values: readonly string[], value: unknown): boolean {
  return typeof value === 'string' && values.includes(value);
}

/**
 * Candidate ids are APP-OWNED identifiers — the renderer prints `[id:<id>]`
 * verbatim, exactly as Stage 5 does. The grammar is therefore structural, not
 * an enumerated charset: it rejects the characters that could forge a semantic
 * token or break the line, and accepts every realistic id form in the repo
 * (UUIDs, `blk_…`/`lnk_…` from `newBlockId`, register references such as
 * `RFI-031`, Outlook EntryIDs, conversation ids). Charset restrictions are
 * deliberately NOT imposed: a provider id may legitimately carry `=`, `+`, `/`
 * or `.`, so over-restricting would reject real rows.
 *
 * Rejected at minimum: any whitespace (space, tab, CR, LF, NBSP, U+2028/9),
 * any control character, and the structural delimiters `[` and `]`.
 */
export function isValidCandidateId(id: unknown): boolean {
  if (typeof id !== 'string') return false;
  const value = id.trim();
  if (value === '') return false;
  if (value.includes('[') || value.includes(']')) return false;
  if (/\s/u.test(value)) return false;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) return false;
  }
  return true;
}

/** The first reason this candidate is invalid, or `null` when it is well-formed. */
function rejectionReasonOf(candidate: ContextCandidate): CandidateRejectionReason | null {
  if (!candidate || typeof candidate !== 'object') return 'not_an_object';
  if (!nonEmpty(candidate.id)) return 'missing_id';
  if (!isValidCandidateId(candidate.id)) return 'invalid_id';
  if (typeof candidate.kind !== 'string') return 'missing_kind';
  if (!memberOf(CONTEXT_CANDIDATE_KINDS, candidate.kind)) return 'unknown_kind';
  if (!memberOf(CONTEXT_CANDIDATE_SCOPES, candidate.scope)) return 'invalid_scope';
  if (candidate.scope === 'project' && !nonEmpty(candidate.projectId)) return 'missing_project_id';
  if (candidate.scope === 'conversation' && !nonEmpty(candidate.conversationId)) {
    return 'missing_conversation_id';
  }
  if (typeof candidate.body !== 'string' || candidate.body.trim() === '') return 'invalid_body';
  if (
    candidate.dedupeKey !== undefined &&
    candidate.dedupeKey !== null &&
    (typeof candidate.dedupeKey !== 'string' || candidate.dedupeKey.trim() === '')
  ) {
    return 'malformed_dedupe_key';
  }
  const provenance = candidate.provenance;
  if (!provenance || typeof provenance !== 'object') return 'invalid_provenance';
  if (parseSourceClass(provenance.sourceClass) === null) return 'invalid_provenance';
  if (parseEvidenceBasis(provenance.evidenceBasis) === null) return 'invalid_provenance';
  if (!memberOf(EVIDENCE_EPISTEMIC_STATES as readonly string[], provenance.epistemic)) {
    return 'invalid_provenance';
  }
  if (
    provenance.currentness !== undefined &&
    provenance.currentness !== null &&
    parseCurrentness(provenance.currentness) === null
  ) {
    return 'invalid_provenance';
  }
  // The relation is a reference to the REAL Stage-5 relation vocabulary
  // (`EntityRelation`). It is rendered raw as `[relation:…]`, so a value the
  // frozen set does not contain is refused before dedupe/budget/render rather
  // than allowed to forge a token.
  if (
    candidate.relation !== undefined &&
    candidate.relation !== null &&
    !memberOf(ENTITY_RELATIONS as readonly string[], candidate.relation)
  ) {
    return 'invalid_relation';
  }
  return null;
}

/** Refuse every invalid candidate, preserving the rest. Never reinterprets. */
export function validateCandidates(candidates: readonly ContextCandidate[]): ValidatedCandidates {
  const valid: ContextCandidate[] = [];
  const rejected: CandidateRejection[] = [];
  candidates.forEach((candidate, index) => {
    const reason = rejectionReasonOf(candidate);
    if (reason) rejected.push({ index, reason });
    else valid.push(candidate);
  });
  return { valid, rejected };
}

function bump(record: Record<string, number>, key: string): void {
  record[key] = (record[key] ?? 0) + 1;
}

/**
 * Build the transient bundle. Pure and synchronous; no persistence, no IPC.
 * Deterministic: identical input yields byte-identical output.
 */
export function buildContextBundle(input: BuildContextBundleInput): ContextBundle {
  const profile = profileOf(input.profile);
  if (!profile) {
    // An unknown profile is a programming error: guessing a broader capability
    // would be the opposite of fail-closed (§16: ambiguity resolves narrower).
    throw new Error(`[ContextBundle] Unknown profile id: ${String(input.profile)}`);
  }
  const budget = budgetFor(input.profile, input.runtime);

  const { valid, rejected } = validateCandidates(input.candidates);
  const rejectedByReason: Record<string, number> = {};
  for (const rejection of rejected) bump(rejectedByReason, rejection.reason);

  const droppedByKind: Record<string, number> = {};

  // 1. Structural scope — foreign rows are dropped BEFORE ranking/budgeting.
  const scoped = filterByScope(valid, {
    projectId: input.projectId,
    conversationId: input.conversationId,
  });
  const scopedVisible: ContextCandidate[] = [];
  for (const entry of scoped) {
    if (entry.visible) scopedVisible.push(entry.candidate);
    else bump(droppedByKind, entry.candidate.kind);
  }

  // 2. Profile — kind permission and the zero-generated-narrative rule. The
  //    rule gets BOTH independent signals (the `modelGenerated` stamp and the
  //    semantic sourceClass) so a mis-stamped candidate still fails closed.
  const profileKept: ContextCandidate[] = [];
  for (const candidate of scopedVisible) {
    if (
      profileAllowsCandidate(
        profile,
        candidate.kind,
        candidate.modelGenerated,
        candidate.provenance.sourceClass
      )
    ) {
      profileKept.push(candidate);
    } else {
      bump(droppedByKind, candidate.kind);
    }
  }

  // 3. Dedupe — deterministic identity, never similarity.
  const { kept: deduped, collapsed } = dedupeCandidates(profileKept);
  for (const candidate of collapsed) bump(droppedByKind, candidate.kind);

  // 4. Order — one total precedence across kinds.
  const ordered = orderCandidates(deduped);

  // 5. Budget — render once, admit under the shared hard caps.
  const entries: BudgetEntry[] = ordered.map((candidate) => ({
    candidate,
    line: renderCandidate(candidate),
  }));
  const plan = planContextBudget(entries, budget);
  for (const [kind, count] of Object.entries(plan.droppedByKind)) {
    droppedByKind[kind] = (droppedByKind[kind] ?? 0) + count;
  }

  // 6. Render — the joined text and the candidates it actually contains.
  const text = plan.included.map((entry) => entry.line).join('\n');
  const candidates = plan.included.map((entry) => entry.candidate);
  const includedByKind: Record<string, number> = {};
  for (const candidate of candidates) bump(includedByKind, candidate.kind);

  const includedTotal = candidates.length;
  const diagnostics: ContextBundleDiagnostics = {
    profile: input.profile,
    runtime: budget.runtime,
    capChars: budget.capChars,
    usedChars: text.length,
    candidateTotal: input.candidates.length,
    validTotal: valid.length,
    includedTotal,
    droppedTotal: input.candidates.length - includedTotal,
    includedByKind,
    droppedByKind,
    rejectedByReason,
    dedupedTotal: collapsed.length,
    overflowPrevented: plan.overflowPrevented,
  };

  return { text, candidates, diagnostics };
}
