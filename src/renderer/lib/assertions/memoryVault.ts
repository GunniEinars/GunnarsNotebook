/**
 * STAGE 6 — PHASE 4: THE MEMORYVAULT MANUAL-MEMORY SEAM.
 *
 * The ONE place the MemoryVault UI resolves an EXPLICIT scope and calls the
 * canonical assertion repository. It exists so the UI cannot construct an
 * assertion itself, cannot infer a project, and cannot reach the retired legacy
 * Minni writers.
 *
 * Scope rules (§10–§11):
 *   • `global` is EXPLICIT — the user chose it, and it never carries a project.
 *   • `project` REQUIRES a canonical projectId; with none, the entry is refused
 *     rather than being assigned to some "recent" project. There is deliberately
 *     no fallback.
 *
 * The axes are NOT decided here: `createManualAssertion` (and Rust) force the
 * frozen fail-closed defaults (origin `user_manual`; unknown / reported_information
 * / unknown / unknown). The UI never exposes a toggle that could upgrade them.
 */

import { createManualAssertion, type AssertionResult } from './repository';
import type { AssertionScope, CreateManualAssertionInput } from './types';

export interface MemoryVaultDraft {
  content: string;
  scope: AssertionScope;
  /** The project chosen by the user. Required (and canonical) for project scope. */
  projectId?: string | null;
}

export type MemoryVaultResolve =
  | { ok: true; input: CreateManualAssertionInput }
  | { ok: false; reason: string };

/** Pure scope/content resolution — no IPC, no inference. */
export function resolveMemoryVaultInput(draft: MemoryVaultDraft): MemoryVaultResolve {
  const content = String(draft.content ?? '').trim();
  if (!content) return { ok: false, reason: 'a memory needs some text' };

  if (draft.scope === 'global') {
    // An explicit global scope never carries a project.
    return { ok: true, input: { content, scope: 'global', projectId: null } };
  }

  const projectId = String(draft.projectId ?? '').trim();
  if (!projectId) {
    return { ok: false, reason: 'choose a project, or store this as a global memory' };
  }
  return { ok: true, input: { content, scope: 'project', projectId } };
}

/**
 * Create a durable user assertion from a MemoryVault draft. Delegates to the
 * canonical repository — no assertion-construction logic lives in the UI.
 */
export async function createMemoryVaultEntry(draft: MemoryVaultDraft): Promise<AssertionResult> {
  const resolved = resolveMemoryVaultInput(draft);
  if (!resolved.ok) {
    return { ok: false, code: 'invalid_input', message: resolved.reason };
  }
  return createManualAssertion(resolved.input);
}
