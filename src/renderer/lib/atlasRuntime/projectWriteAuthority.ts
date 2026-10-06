/**
 * PROJECT IDENTITY RESOLUTION is not PROJECT WRITE AUTHORITY.
 *
 * Confirmed live by the v3.79.20 adversarial review (HIGH-1): on a turn whose
 * scope was `none` — no project open, no project named by the user — the model
 * could supply a project reference in its own tool arguments (`_projectName`,
 * a name in `projectId`, or a real UUID borrowed from `list_projects` / the
 * context snapshot) and the write LANDED on that project and reported success.
 *
 * The model may resolve an IDENTITY for a READ ("which project's tasks are
 * these?"). That is not authority to CHOOSE the project a write lands in. Only
 * the USER establishes write authority, and only through:
 *
 *   • the active/current project the user selected in the UI;
 *   • a project the user's OWN current message names (deterministically
 *     resolved by `preflightProject`, never by the model);
 *   • a project created in THIS request, when the user asked to create it and
 *     continue into it;
 *   • a trusted non-chat executor declaring the project it manages (the
 *     autonomous loop, a playbook, the renderer bridge) — those surfaces have
 *     their own authority and no user message to derive one from.
 *
 * A project reference supplied only by model tool args, `list_projects` output,
 * the context snapshot, memory or the working set must NOT create authority.
 *
 * This module is the ONE decision, shared by every project-scoped write path,
 * so a new caller cannot re-derive a laxer rule. It is pure: no IPC, no store.
 */

import type { ProjectScopeState } from './entityPreflight';

export interface ProjectAuthorityInput {
  /** The turn's own message-derived scope (`preflightProject`). */
  scope?: ProjectScopeState;
  /** `ExecutionContext.projectId` — the project the user has open. */
  activeProjectId?: string;
  /** `ExecutionContext.namedProjectId` — the project THIS message named. */
  namedProjectId?: string;
  /** `ExecutionContext.lastCreatedProjectId` — created this turn, or the loop's managed project. */
  lastCreatedProjectId?: string;
  /** `ExecutionContext.executionProjectId` — declared by a trusted non-chat executor. */
  executionProjectId?: string;
  /** `ExecutionContext.createdProjectThisTurnId` — a project CREATED in this execution. */
  createdProjectThisTurnId?: string;
}

export type ProjectAuthoritySource =
  | 'named-in-request'
  | 'created-in-request'
  | 'managed-execution'
  | 'open-project';

const SOURCE_LABEL: Record<ProjectAuthoritySource, string> = {
  'named-in-request': 'the project named in this request',
  'created-in-request': 'the project created in this request',
  'managed-execution': 'the project this execution is managing',
  'open-project': 'the open project',
};

export interface ProjectWriteAuthority {
  /** Project ids the APPLICATION (never the model) established for this execution. */
  readonly ids: ReadonlySet<string>;
  readonly sources: ReadonlyMap<string, ProjectAuthoritySource>;
  /** A human label for one authority id, for a truthful refusal. */
  labelFor(id: string): string | undefined;
  /** A human description of the whole set, for a truthful refusal. */
  describe(): string;
}

export function projectWriteAuthorityOf(input: ProjectAuthorityInput): ProjectWriteAuthority {
  const sources = new Map<string, ProjectAuthoritySource>();
  const add = (id: unknown, source: ProjectAuthoritySource): void => {
    const value = typeof id === 'string' ? id.trim() : '';
    if (value && !sources.has(value)) sources.set(value, source);
  };

  const scope = input.scope;
  if (scope && scope.kind === 'trusted') add(scope.projectId, 'named-in-request');
  add(input.namedProjectId, 'named-in-request');
  add(input.createdProjectThisTurnId, 'created-in-request');
  add(input.lastCreatedProjectId, 'managed-execution');
  add(input.executionProjectId, 'managed-execution');
  add(input.activeProjectId, 'open-project');

  const ids = new Set(sources.keys());
  return {
    ids,
    sources,
    labelFor: (id) => {
      const source = sources.get(id);
      return source ? SOURCE_LABEL[source] : undefined;
    },
    describe: () => {
      if (sources.size === 0) return 'no project is open or named in this request';
      const labels = new Set<string>();
      for (const source of sources.values()) labels.add(SOURCE_LABEL[source]);
      return [...labels].join(' or ');
    },
  };
}

export type ProjectTargetVerdict = 'authorized' | 'no-authority' | 'not-authorized';

/**
 * Does the application-established authority cover a resolved project target?
 *
 * `no-authority`  — nothing was open or named; a project the model supplied
 *                   cannot stand in for user authority.
 * `not-authorized` — a project WAS established, but the resolved target is a
 *                   different one the request did not name.
 */
export function verdictForProjectTarget(
  authority: ProjectWriteAuthority,
  resolvedId: string
): ProjectTargetVerdict {
  if (authority.ids.size === 0) return 'no-authority';
  return authority.ids.has(resolvedId) ? 'authorized' : 'not-authorized';
}
