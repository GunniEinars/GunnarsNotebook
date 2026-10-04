/**
 * STAGE 6 — THE ASSERTION REPOSITORY (the renderer write/read path).
 *
 * This is the renderer half of `project_memory_assertions` (schema v41). It
 * owns the things that must be resolved against canonical sources BEFORE a row
 * is written:
 *
 *   • the deterministic `dedupe_key` (`dedupe.ts`);
 *   • application-level validation (`validate.ts`);
 *   • PROMOTION SOURCE RESOLUTION — a promoted assertion must name a REAL,
 *     addressable source, and its content and semantic axes are COPIED from
 *     that source, never supplied by the model.
 *
 * It adds NO authority. Every write goes through the Rust command, which
 * enforces the schema and the lineage rules; nothing here trusts a
 * model-supplied id or a model-written summary as the promoted content.
 *
 * PROMOTION PRESERVES; IT NEVER UPGRADES. A promoted source's `sourceClass` /
 * `evidenceBasis` / `epistemic` / `currentness` are copied unchanged. A manual
 * entry is FORCED to the fail-closed defaults (Rust) — arbitrary text is never
 * `observed`, `confirmed` or `current` merely because a person typed it.
 */

import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import type { Currentness, EvidenceBasis, EvidenceEpistemic, SourceClass } from '../evidence/types';
import { extractUserConfirmation } from '../evidence/userConfirmation';
import { assertionDedupeKey } from './dedupe';
import { validateScope } from './validate';
import type {
  AssertionProvenance,
  AssertionScope,
  CreateManualAssertionInput,
  ListAssertionsCriteria,
  ProjectMemoryAssertion,
} from './types';

/** Bounds on stored content — a claim, not a document. */
export const ASSERTION_MAX_CONTENT_CHARS = 2000;
export const ASSERTION_MAX_EXCERPT_CHARS = 400;

function flatten(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, max);
}

// ── Promotion source resolution ──────────────────────────────────────────────

export interface PromotionSourceRef {
  sourceType: string;
  sourceId: string;
  /** For a conversation source: the zero-based message index. */
  sourceRevision?: string | null;
  /** The effective project this promotion is for, when project-scoped. */
  expectedProjectId?: string | null;
}

export interface ResolvedPromotionSource {
  content: string;
  sourceClass: SourceClass;
  evidenceBasis: EvidenceBasis;
  epistemic: EvidenceEpistemic;
  currentness: Currentness;
  projectId?: string | null;
  provenance: Required<AssertionProvenance>;
}

/**
 * A conversation turn is addressable by `(conversationId, messageIndex)`; the
 * message must be the USER's own (a model statement is not a user assertion).
 * The Stage-5 `extractUserConfirmation` decides whether the utterance is a
 * genuine confirmation — only then is it `user_confirmation`/`confirmed`.
 */
async function resolveConversationSource(
  ref: PromotionSourceRef,
): Promise<ResolvedPromotionSource | null> {
  const indexText = String(ref.sourceRevision ?? '').trim();
  if (!ref.sourceId || !/^\d+$/.test(indexText)) return null;
  const index = Number(indexText);
  let row: { projectId?: unknown; messages?: unknown } | null = null;
  try {
    row = await tauriAdapter.invoke('ai:getConversation', ref.sourceId);
  } catch {
    return null;
  }
  const messages = Array.isArray(row?.messages) ? (row?.messages as Array<Record<string, unknown>>) : [];
  const message = messages[index];
  if (!message || String(message.role ?? '') !== 'user') return null;
  const raw = flatten(message.content, ASSERTION_MAX_CONTENT_CHARS);
  if (!raw) return null;
  const confirmation = extractUserConfirmation(raw);
  const content = confirmation ? flatten(confirmation, ASSERTION_MAX_CONTENT_CHARS) : raw;
  return {
    content,
    sourceClass: 'conversation',
    evidenceBasis: confirmation ? 'user_confirmation' : 'reported_information',
    epistemic: confirmation ? 'confirmed' : 'unknown',
    currentness: 'unknown',
    projectId: typeof row?.projectId === 'string' ? row.projectId : null,
    provenance: {
      sourceType: 'conversation',
      sourceId: ref.sourceId,
      revision: String(index),
      excerpt: flatten(confirmation ?? raw, ASSERTION_MAX_EXCERPT_CHARS),
    },
  };
}

/** A communication is a real ledger row; its own words are the excerpt. */
async function resolveCommunicationSource(
  ref: PromotionSourceRef,
): Promise<ResolvedPromotionSource | null> {
  if (!ref.sourceId) return null;
  let row: Record<string, unknown> | null = null;
  try {
    row = (await ipc.communication.get(ref.sourceId)) as unknown as Record<string, unknown> | null;
  } catch {
    return null;
  }
  if (!row) return null;
  const analysis = (row.analysis ?? {}) as Record<string, unknown>;
  const subject = flatten(row.subject, 200);
  const summary = flatten(analysis.summary, ASSERTION_MAX_CONTENT_CHARS);
  const body = flatten(row.bodyText ?? row.body, ASSERTION_MAX_CONTENT_CHARS);
  const content = flatten([subject, summary || body].filter(Boolean).join(' — '), ASSERTION_MAX_CONTENT_CHARS);
  if (!content) return null;
  return {
    content,
    sourceClass: 'project_evidence',
    evidenceBasis: 'reported_information',
    epistemic: 'observed',
    currentness: 'unknown',
    projectId: typeof row.projectId === 'string' ? row.projectId : null,
    provenance: {
      sourceType: 'communication',
      sourceId: ref.sourceId,
      revision: null,
      excerpt: flatten((summary || body || subject) as unknown, ASSERTION_MAX_EXCERPT_CHARS),
    },
  };
}

/**
 * Resolve a promotion source to verified content + copied axes, or `null` when
 * the source cannot be trusted/does not exist. Never invents content.
 */
export async function resolvePromotionSource(
  ref: PromotionSourceRef,
): Promise<ResolvedPromotionSource | null> {
  switch (ref.sourceType) {
    case 'conversation':
      return resolveConversationSource(ref);
    case 'communication':
      return resolveCommunicationSource(ref);
    default:
      return null;
  }
}

// ── Results ──────────────────────────────────────────────────────────────────

export type AssertionFailureCode =
  | 'invalid_input'
  | 'source_unresolved'
  | 'project_mismatch'
  | 'scope_mismatch'
  | 'not_found'
  | 'write_failed';

export type AssertionResult =
  | { ok: true; assertion: ProjectMemoryAssertion; created: boolean }
  | { ok: false; code: AssertionFailureCode; message: string };

function failure(code: AssertionFailureCode, message: string): AssertionResult {
  return { ok: false, code, message };
}

// ── Reads ────────────────────────────────────────────────────────────────────

export async function getAssertion(id: string): Promise<ProjectMemoryAssertion | null> {
  if (!id) return null;
  try {
    return (await ipc.assertion.get(id)) ?? null;
  } catch {
    return null;
  }
}

/** Read back the row for a deterministic identity, if one exists. */
export async function getAssertionByDedupe(
  dedupeKey: string,
): Promise<ProjectMemoryAssertion | null> {
  if (!dedupeKey) return null;
  try {
    return (await ipc.assertion.getByDedupe(dedupeKey)) ?? null;
  } catch {
    return null;
  }
}

export async function listAssertions(
  criteria: ListAssertionsCriteria = {},
): Promise<ProjectMemoryAssertion[]> {
  try {
    return (await ipc.assertion.list(criteria)) ?? [];
  } catch {
    return [];
  }
}

// ── Manual entry (fail-closed defaults) ──────────────────────────────────────

/**
 * Store a memory the user typed. The axes are the fail-closed defaults — Rust
 * forces them, so this path can never claim `observed`/`confirmed`/`current`.
 */
export async function createManualAssertion(
  input: CreateManualAssertionInput,
): Promise<AssertionResult> {
  const content = flatten(input.content, ASSERTION_MAX_CONTENT_CHARS);
  if (!content) return failure('invalid_input', 'a memory needs some text');
  const scopeCheck = validateScope(input.scope, input.projectId);
  if (!scopeCheck.ok) return failure('invalid_input', scopeCheck.reason);

  const dedupeKey = assertionDedupeKey({
    scope: input.scope,
    projectId: input.projectId,
    origin: 'user_manual',
    originSourceType: null,
    originSourceId: null,
    content,
  });

  return writeAssertion(
    {
      scope: input.scope,
      projectId: input.projectId ?? null,
      origin: 'user_manual',
      content,
      dedupeKey,
      replacesId: input.replacesId ?? null,
    },
    input.replacesId ?? null,
  );
}

// ── Promotion ────────────────────────────────────────────────────────────────

export interface PromoteAssertionInput {
  sourceType: string;
  sourceId: string;
  sourceRevision?: string | null;
  scope: AssertionScope;
  /** The effective project. Required for project scope. */
  projectId?: string | null;
  replacesId?: string | null;
}

/**
 * Promote a real source into durable user memory. The content and axes are
 * COPIED from the resolved source; the model supplies only the source identity
 * and the scope. Fails closed on an unresolved source, a foreign project or a
 * scope mismatch.
 */
export async function promoteAssertion(input: PromoteAssertionInput): Promise<AssertionResult> {
  const scopeCheck = validateScope(input.scope, input.projectId);
  if (!scopeCheck.ok) return failure('invalid_input', scopeCheck.reason);

  const source = await resolvePromotionSource({
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    sourceRevision: input.sourceRevision,
    expectedProjectId: input.projectId,
  });
  if (!source) {
    return failure(
      'source_unresolved',
      `could not resolve a ${input.sourceType} source with id ${input.sourceId} — nothing was remembered`,
    );
  }

  // Scope/lineage safety: a project source cannot silently become global, and a
  // project assertion must belong to the source's own project.
  if (input.scope === 'global') {
    if (source.projectId) {
      return failure(
        'scope_mismatch',
        'this source belongs to a project, so it cannot be remembered as a global memory',
      );
    }
  } else if (source.projectId && input.projectId && source.projectId !== input.projectId) {
    return failure(
      'project_mismatch',
      'this source belongs to another project, so it was not remembered for this one',
    );
  }

  const dedupeKey = assertionDedupeKey({
    scope: input.scope,
    projectId: input.projectId,
    origin: 'user_promoted',
    originSourceType: source.provenance.sourceType,
    originSourceId: source.provenance.sourceId,
    content: source.content,
  });

  return writeAssertion(
    {
      scope: input.scope,
      projectId: input.projectId ?? null,
      origin: 'user_promoted',
      content: source.content,
      sourceClass: source.sourceClass,
      evidenceBasis: source.evidenceBasis,
      epistemic: source.epistemic,
      currentness: source.currentness,
      dedupeKey,
      originSourceType: source.provenance.sourceType,
      originSourceId: source.provenance.sourceId,
      originSourceRevision: source.provenance.revision,
      originExcerpt: source.provenance.excerpt,
      replacesId: input.replacesId ?? null,
    },
    input.replacesId ?? null,
  );
}

/** Shared write path: pre-check replacement, call the command, read back. */
async function writeAssertion(
  payload: Record<string, unknown>,
  replacesId: string | null,
): Promise<AssertionResult> {
  if (replacesId) {
    const prior = await getAssertion(replacesId);
    if (!prior) return failure('not_found', 'the assertion to correct does not exist');
    // Light pre-checks only (target exists, compatible scope/project, not
    // self). The full lineage walk belongs to the Rust command, which holds the
    // whole chain — a renderer that fetched only the immediate prior could not
    // see a cycle, and would wrongly refuse a correction of a correction whose
    // own `replaces_id` points further back.
    const scope = (payload.scope as AssertionScope) ?? 'project';
    const projectId = (payload.projectId as string | null | undefined) ?? null;
    if (prior.scope !== scope) {
      return failure('invalid_input', `a ${scope} assertion may not replace a ${prior.scope} assertion`);
    }
    if (prior.scope === 'project' && (prior.projectId ?? '') !== (projectId ?? '')) {
      return failure('invalid_input', 'a correction must stay within the same project');
    }
  }

  try {
    // Deterministic idempotency: the identity is the row's dedupe key, so an
    // exact re-promotion is reported as "already stored", never as a new write.
    const dedupeKey = String(payload.dedupeKey ?? '');
    const existing = dedupeKey ? await getAssertionByDedupe(dedupeKey) : null;
    if (existing) {
      return { ok: true, assertion: existing, created: false };
    }
    const assertion = await ipc.assertion.create(payload);
    if (!assertion || typeof assertion.id !== 'string') {
      return failure('write_failed', 'the assertion could not be stored');
    }
    return { ok: true, assertion, created: true };
  } catch (e) {
    return failure('write_failed', String((e as Error)?.message ?? e));
  }
}

// ── Retraction ───────────────────────────────────────────────────────────────

export async function retractAssertion(id: string): Promise<AssertionResult> {
  if (!id) return failure('invalid_input', 'which memory?');
  const existing = await getAssertion(id);
  if (!existing) return failure('not_found', `no memory with id ${id}`);
  try {
    const assertion = await ipc.assertion.retract(id);
    return { ok: true, assertion, created: false };
  } catch (e) {
    return failure('write_failed', String((e as Error)?.message ?? e));
  }
}
