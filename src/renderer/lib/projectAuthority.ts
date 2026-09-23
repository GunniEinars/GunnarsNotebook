/**
 * Project authority — the IPC-aware half of `projectLifecycle.ts`.
 *
 * `projectLifecycle.ts` is pure on purpose: the vocabulary, the predicate and
 * the refusal sentence are unit-testable with no adapter, which is what lets
 * the guard suite replay real incidents. This module adds the one thing the pure
 * half cannot have — reading the project row — and nothing else.
 *
 * NO CACHE, DELIBERATELY.
 *
 * The tempting optimisation is a few seconds of TTL so a turn making several
 * writes reads once. That would open exactly the race the release calls out:
 * Atlas begins analysing while a project is Active, the user freezes it, the
 * analysis finishes and the cached answer still says Active. `project:get` is a
 * primary-key read on a local SQLite file; the check is cheap enough that
 * trading correctness for it would be indefensible. Every consequential action
 * reads the row fresh, at the moment it is about to act.
 */

import { tauriAdapter } from './tauriAdapter';
import type { Project } from './bindings';
import {
  blockProjectMutation,
  projectAuthority,
  type ProjectAuthority,
} from './projectLifecycle';

/** The refusal shape every tool handler already returns. */
export interface AuthorityRefusal {
  refused: true;
  reason: string;
  content: string;
  metadata: { notApplied: true };
}

/** Read one project row. Returns null when it does not exist. */
export async function loadProject(projectId: string | null | undefined): Promise<Project | null> {
  const id = String(projectId ?? '').trim();
  if (!id) return null;
  try {
    const project = await tauriAdapter.invoke<Project | null>('project:get', id);
    return project ?? null;
  } catch {
    // A read failure is NOT "the project is fine". Treat it as unknown, which
    // `projectAuthority` reads as Active — the same asymmetry the vocabulary
    // uses, so a database hiccup cannot lock a user out of their own project.
    return null;
  }
}

/** The authority for a project id, plus the row it came from when available. */
export async function authorityForProjectId(
  projectId: string | null | undefined,
): Promise<{ authority: ProjectAuthority; project: Project | null }> {
  const project = await loadProject(projectId);
  return { authority: projectAuthority(project), project };
}

/**
 * Should this write proceed? `null` means yes.
 *
 * The message names the project when the row was readable, because "This
 * project is frozen" is much less useful than '"Menningarhúsið" is frozen'
 * when the turn was about a project the user did not have on screen.
 */
export async function blockMutationForProjectId(
  projectId: string | null | undefined,
): Promise<AuthorityRefusal | null> {
  const project = await loadProject(projectId);
  if (!project) return null;
  return blockProjectMutation(project, project.name);
}

/**
 * The same gate for a write whose target row names a project (an `update_rfi`
 * resolved by subject, which carries no `projectId` of its own).
 *
 * Reads the id off either spelling, because a register row comes from Rust as
 * camelCase but a legacy row or a fixture may hold `project_id` — the
 * `??`-fallback rule the legacy-field-name class of bug established.
 */
export async function blockMutationForRow(
  row: Record<string, any> | null | undefined,
): Promise<AuthorityRefusal | null> {
  const projectId = row?.projectId ?? row?.project_id;
  if (!projectId) return null;
  return blockMutationForProjectId(String(projectId));
}
