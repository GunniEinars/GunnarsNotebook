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
 * The answer to "may Atlas write to THIS project?", for a caller that needs the
 * decision itself rather than the tool-handler refusal shape.
 *
 * `blockMutationForProjectId` answers the same question, but collapses two
 * outcomes that a multi-destination writer must tell apart: an absent project is
 * `null` (the handler's own not-found path) while an allowed project is also
 * `null`. A writer that resolves its destinations as a LIST — the Outlook →
 * Dagatal sync across several projects — cannot act on `null` alone: it needs to
 * know whether "no refusal" means "writable" or "this row no longer exists".
 */
export type ProjectWriteAuthorityCode =
  | 'writable'
  | 'not-found'
  | 'unverified'
  | 'frozen'
  | 'closed'
  | 'finished'
  | 'unknown';

export interface ProjectWriteAuthority {
  code: ProjectWriteAuthorityCode;
  writable: boolean;
  projectId: string;
  /** The project's own name when the row was readable; `''` otherwise. */
  projectName: string;
  /** Short, user-facing summary for a report row; `''` when writable. */
  reason: string;
  /** The full refusal sentence (`Nothing was changed.` contract); `''` when writable. */
  refusal: string;
  /** Metadata code carried by a refusal, when there is one. */
  outcomeCode?: string;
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
 * Resolve the write decision for ONE project, reading the row FRESH.
 *
 * This is the strict form used by a writer that must decide per destination
 * (the calendar sync). It distinguishes:
 *
 *   • `writable`   — the row exists and its lifecycle/status permit a write.
 *   • `not-found`  — no row with that id. A destination that no longer exists
 *                    must never receive a row, so this is a REFUSAL here even
 *                    though `blockMutationForProjectId` lets it fall through to
 *                    the handler's own not-found message.
 *   • `unverified` — the read failed. FAIL CLOSED, exactly as before.
 *   • `frozen` / `closed` / `finished` / `unknown` — the lifecycle answer.
 */
export async function resolveProjectWriteAuthority(
  projectId: string | null | undefined,
): Promise<ProjectWriteAuthority> {
  const id = String(projectId ?? '').trim();
  if (!id) {
    return {
      code: 'not-found',
      writable: false,
      projectId: '',
      projectName: '',
      reason: 'no project was named',
      refusal: 'No project was named, so nothing could be written. Nothing was changed.',
      outcomeCode: 'PROJECT_NOT_FOUND',
    };
  }
  let project: Project | null;
  try {
    project = (await tauriAdapter.invoke<Project | null>('project:get', id)) ?? null;
  } catch (e) {
    // FAIL CLOSED on a failed read (3.67.1). "I could not read the project"
    // does not show that the user authorised Atlas to change it.
    appWarn('[ProjectLifecycle]', 'Could not read the project to authorise an Atlas write — refused', {
      projectId: id,
      error: String(e),
    });
    return {
      code: 'unverified',
      writable: false,
      projectId: id,
      projectName: '',
      reason: 'the project could not be read',
      refusal:
        `Atlas could not read the project's state to confirm it may be changed (${String(e)}). ` +
        `Try again in a moment. Nothing was changed.`,
      outcomeCode: 'PROJECT_UNREADABLE',
    };
  }
  reportUnknownLifecycle(project);
  if (!project) {
    return {
      code: 'not-found',
      writable: false,
      projectId: id,
      projectName: '',
      reason: 'the project no longer exists',
      refusal: `No project with the id "${id}" was found, so nothing was written. Nothing was changed.`,
      outcomeCode: 'PROJECT_NOT_FOUND',
    };
  }
  const block = blockProjectMutation(project, project.name);
  if (block) {
    return {
      code: block.reason as ProjectWriteAuthorityCode,
      writable: false,
      projectId: id,
      projectName: String(project.name ?? ''),
      reason: projectWriteReason(block.reason, String(project.name ?? '')),
      refusal: block.content,
      outcomeCode: block.metadata.outcomeCode,
    };
  }
  return {
    code: 'writable',
    writable: true,
    projectId: id,
    projectName: String(project.name ?? ''),
    reason: '',
    refusal: '',
  };
}

/** A short report phrase for each refusal, with the project named when known. */
function projectWriteReason(reason: string, projectName: string): string {
  const named = projectName ? `"${projectName}"` : 'the project';
  switch (reason) {
    case 'frozen':
      return `${named} is frozen`;
    case 'closed':
      return `${named} is closed`;
    case 'finished':
      return `${named} is finished (archived, completed or cancelled)`;
    case 'unknown':
      return `${named} has an unrecognised lifecycle value`;
    default:
      return `${named} is not open for Atlas management`;
  }
}

/**
 * Should this write proceed? `null` means yes.
 *
 * The message names the project when the row was readable, because "This
 * project is frozen" is much less useful than '"Menningarhúsið" is frozen'
 * when the turn was about a project the user did not have on screen.
 *
 * An ABSENT row still returns `null` here, preserving the established contract
 * that the handler/registry owns its own not-found message. A caller that must
 * refuse an absent destination (the calendar sync) uses
 * `resolveProjectWriteAuthority` instead.
 */
export async function blockMutationForProjectId(
  projectId: string | null | undefined,
): Promise<AuthorityRefusal | null> {
  const id = String(projectId ?? '').trim();
  if (!id) return null;
  const authority = await resolveProjectWriteAuthority(id);
  if (authority.writable || authority.code === 'not-found') return null;
  return {
    refused: true,
    reason: authority.code,
    content: authority.refusal,
    metadata: { notApplied: true, outcomeCode: authority.outcomeCode },
  };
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
