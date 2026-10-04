/**
 * STAGE 6 — DURABLE USER ASSERTIONS (the renderer type contract).
 *
 * A `ProjectMemoryAssertion` is ONE durable user claim: something the user
 * deliberately PROMOTED from a real source, or typed directly. It lives in
 * `project_memory_assertions` (schema v41).
 *
 * This interface mirrors the Rust binding `ProjectMemoryAssertion` field for
 * field (serde `rename_all = "camelCase"`). It is declared by hand rather than
 * imported from `lib/bindings/` so the assertion tests do not depend on a
 * generated artifact; `stage6AssertionsSchema.test.ts` pins the field set
 * against the v41 migration so the two cannot drift.
 *
 * WHAT IT IS NOT: it is not project truth (`application_state` is), not model
 * prose, not conversation persistence and not RAG. The four semantic axes are
 * COPIED from the source at promotion — a promoted conversation statement stays
 * `sourceClass = conversation`; it is never upgraded to `project_evidence` just
 * because it became durable.
 */

import type {
  Currentness,
  EvidenceBasis,
  EvidenceEpistemic,
  SourceClass,
} from '../evidence/types';

/** `project` | `global` — there is deliberately NO conversation scope. */
export type AssertionScope = 'project' | 'global';

/** `user_promoted` | `user_manual` — there is NO system/model origin. */
export type AssertionOrigin = 'user_promoted' | 'user_manual';

/** `active` | `retracted`. Retraction is a state, never a delete. */
export type AssertionStatus = 'active' | 'retracted';

export interface ProjectMemoryAssertion {
  id: string;
  scope: AssertionScope;
  /** Required for a project assertion; `null` for a global one. */
  projectId: string | null;
  content: string;
  origin: AssertionOrigin;
  sourceClass: SourceClass;
  evidenceBasis: EvidenceBasis;
  epistemic: EvidenceEpistemic;
  currentness: Currentness;
  status: AssertionStatus;
  /** The exact prior assertion this row corrects, if any. */
  replacesId: string | null;
  /** Deterministic identity (UNIQUE) — idempotency, never equivalence. */
  dedupeKey: string;

  // ── Origin provenance, kept SEPARATE from the semantics above ─────────────
  originSourceType: string | null;
  originSourceId: string | null;
  originSourceRevision: string | null;
  originExcerpt: string | null;

  promotedAt: number;
  createdAt: number;
  updatedAt: number;
}

/** A promoted assertion always carries provenance; a manual one may not. */
export interface AssertionProvenance {
  sourceType: string;
  sourceId: string;
  revision?: string | null;
  excerpt: string;
}

export interface CreateManualAssertionInput {
  content: string;
  scope: AssertionScope;
  /** Required when `scope = 'project'`. */
  projectId?: string | null;
  /** Optional correction target — validated by the repository and by Rust. */
  replacesId?: string | null;
}

export interface CreatePromotedAssertionInput {
  /** The verified content copied from the resolved source. */
  content: string;
  scope: AssertionScope;
  projectId?: string | null;
  sourceClass: SourceClass;
  evidenceBasis: EvidenceBasis;
  epistemic: EvidenceEpistemic;
  currentness: Currentness;
  provenance: AssertionProvenance;
  replacesId?: string | null;
}

export interface ListAssertionsCriteria {
  scope?: AssertionScope;
  projectId?: string;
  /** Include global assertions alongside a project's, where the profile permits. */
  includeGlobal?: boolean;
  includeRetracted?: boolean;
  includeSuperseded?: boolean;
  limit?: number;
}
