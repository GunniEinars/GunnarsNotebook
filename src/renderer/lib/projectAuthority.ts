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
import { appWarn } from '../store/useLogStore';
import type { Project } from './bindings';
import { blockProjectMutation, lifecycleDiagnostic } from './projectLifecycle';

/** The refusal shape every tool handler already returns. */
export interface AuthorityRefusal {
  refused: true;
  reason: string;
  content: string;
  metadata: { notApplied: true; outcomeCode?: string };
}

/**
 * An unrecognised lifecycle value is diagnosed ONCE per project per session.
 *
 * The refusal itself is per-action and always shown; the LOG line would
 * otherwise repeat on every read and write of the same row, which is how a real
 * warning gets scrolled away. Keyed on the project id AND the offending value,
 * so a value that changes is reported again.
 */
const reportedLifecycleValues = new Map<string, string>();

export function __resetLifecycleDiagnostics(): void {
  reportedLifecycleValues.clear();
}

function reportUnknownLifecycle(project: Project | null): void {
  if (!project) return;
  const diagnostic = lifecycleDiagnostic(project, String(project.name ?? ''));
  if (!diagnostic) return;
  const key = String(project.id);
  const value = String(project.lifecycle ?? '');
  if (reportedLifecycleValues.get(key) === value) return;
  reportedLifecycleValues.set(key, value);
  appWarn('[ProjectLifecycle]', diagnostic);
}

/**
 * Diagnose a whole LIST of rows.
 *
 * The write gate alone would only ever report a project the user happened to
 * write to — so the project a typo actually froze would stay silent until an
 * action was refused. `list_projects` is where a user (and the model) sees the
 * portfolio, so it reports there too; the per-project/value dedup keeps it to
 * one line per offending row per session.
 */
export function reportLifecycleDiagnostics(rows: Array<Project | null | undefined> | null | undefined): void {
  for (const row of rows ?? []) reportUnknownLifecycle((row as Project) ?? null);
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
  const id = String(projectId ?? '').trim();
  if (!id) return null;
  let project: Project | null;
  try {
    project = (await tauriAdapter.invoke<Project | null>('project:get', id)) ?? null;
  } catch (e) {
    // FAIL CLOSED on a failed read (changed in 3.67.1). This gate stands in
    // front of ATLAS's writes, not the user's own edits, and "I could not read
    // the project" does not show that the user authorised Atlas to change it —
    // the reasoning 3.66.1 applied to an unrecognised lifecycle value applies
    // equally to no answer at all. The refusal says why and is retryable; a
    // project that genuinely does not exist (`Ok(None)`) still falls through to
    // the handler's own not-found refusal.
    appWarn('[ProjectLifecycle]', 'Could not read the project to authorise an Atlas write — refused', {
      projectId: id,
      error: String(e),
    });
    return {
      refused: true,
      reason: 'unverified',
      content:
        `Atlas could not read the project's state to confirm it may be changed (${String(e)}). ` +
        `Try again in a moment. Nothing was changed.`,
      metadata: { notApplied: true, outcomeCode: 'PROJECT_UNREADABLE' },
    };
  }
  reportUnknownLifecycle(project);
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
