/**
 * B2 project identity — ONE validated scope for a chat turn.
 *
 * The review found the authorization and the payload could be resolved from
 * DIFFERENT fields: a standalone register page publishes its open project as
 * `surfaceProjectId` in the atlas context store, while the controller built the
 * cloud snapshot from the ROUTE `projectId`. On such a page the route id is
 * absent, so the consent request was bound to the surface project while the
 * snapshot was built with no project — a project-scoped authorization
 * accompanying a portfolio-wide payload.
 *
 * This module is the pure decision. It resolves ONE scope, in precedence order,
 * and REFUSES to fall through to a lower-precedence source when a
 * higher-precedence one was supplied but cannot be validated. "The open page
 * named a project I cannot read" is not a reason to send the whole portfolio.
 *
 * Precedence:
 *   1. a typed Notebook operation's explicitly selected project;
 *   2. the project the USER's own message named (trusted preflight);
 *   3. the route's `/projects/:id`;
 *   4. the project a standalone register surface has open.
 *
 * A project id is only accepted when it is present in the live project list.
 * `none` means the turn genuinely has no project scope (global chat), which is
 * an explicit portfolio scope and must be authorised as one.
 */
export interface ProjectIdentityRow {
  id: string;
  name?: string | null;
  projectNr?: string | null;
}

export type TurnProjectScope =
  | {
      kind: 'project';
      id: string;
      name: string;
      source: 'operation' | 'named' | 'route' | 'surface';
    }
  | { kind: 'none'; source: 'none' }
  | {
      kind: 'invalid';
      source: 'operation' | 'named' | 'route' | 'surface';
      requested: string;
    };

export interface ResolveTurnProjectScopeInput {
  /** A typed Notebook operation's selected project (already app-validated). */
  operationProjectId?: string | null;
  /** The project the USER's own message named (trusted preflight only). */
  namedProjectId?: string | null;
  /** The route's `/projects/:id`. */
  routeProjectId?: string | null;
  /** The project a standalone register page has open. */
  surfaceProjectId?: string | null;
  /** The live project rows read at the start of the turn. */
  projects: readonly ProjectIdentityRow[];
}

/**
 * Shown when an explicit project context could not be validated. Cloud content
 * is withheld; the turn may still run locally, where no egress boundary applies.
 */
export const PROJECT_SCOPE_UNVERIFIED_NOTICE =
  'This turn is about a project the app could not verify, so nothing was sent to the cloud model. ' +
  'Nothing was changed.';

/**
 * M2 (B2 closeout) - a named project may not silently become a turn in a
 * DIFFERENT project's conversation. The context, consent and tools would all
 * belong to the named project while the transcript belonged to the open one,
 * so the answer would be saved somewhere the user is not looking.
 *
 * Deliberately a refusal, not a redirect: moving the user to another
 * conversation mid-turn would change what Clear, reload and the composer act
 * on. An explicit portfolio conversation is the one place a named-project
 * turn may live, because a portfolio transcript is already allowed to hold
 * turns about any project.
 */
export function conversationProjectMismatchNotice(
  conversationProjectName: string,
  turnProjectName: string
): string {
  return (
    `This chat is the ${conversationProjectName} conversation, but that request is about ` +
    `${turnProjectName}, so it was not added here. Open ${turnProjectName} and ask again there. ` +
    'Nothing was changed.'
  );
}

/** An explicit conversation identity that cannot be read is never a portfolio fallback. */
export const CONVERSATION_SCOPE_UNVERIFIED_NOTICE =
  'The project for this conversation could not be verified, so nothing was sent and nothing was saved. ' +
  'Nothing was changed.';

function clean(id: string | null | undefined): string {
  return typeof id === 'string' ? id.trim() : '';
}

function valid(rows: readonly ProjectIdentityRow[], id: string): ProjectIdentityRow | undefined {
  return rows.find((row) => String(row?.id ?? '') === id);
}

export function resolveTurnProjectScope(
  input: ResolveTurnProjectScopeInput
): TurnProjectScope {
  const rows = Array.isArray(input.projects) ? input.projects : [];
  const candidates: Array<{
    source: 'operation' | 'named' | 'route' | 'surface';
    id: string;
  }> = [
    { source: 'operation', id: clean(input.operationProjectId) },
    { source: 'named', id: clean(input.namedProjectId) },
    { source: 'route', id: clean(input.routeProjectId) },
    { source: 'surface', id: clean(input.surfaceProjectId) },
  ];

  for (const candidate of candidates) {
    if (!candidate.id) continue;
    const row = valid(rows, candidate.id);
    if (!row) {
      // An explicit project context that cannot be validated is a REFUSAL, not
      // a reason to fall back to a lower-precedence or portfolio scope.
      return { kind: 'invalid', source: candidate.source, requested: candidate.id };
    }
    return {
      kind: 'project',
      id: candidate.id,
      name: String(row.name ?? '').trim() || candidate.id,
      source: candidate.source,
    };
  }

  return { kind: 'none', source: 'none' };
}

/**
 * Every OTHER project's identity markers, for the result-level egress backstop.
 * The authorized project is excluded by id; a row with an empty id is ignored.
 */
export function foreignProjectIdentities(
  projects: readonly ProjectIdentityRow[],
  authorizedProjectId: string | null | undefined
): Array<{ id: string; name?: string; projectNr?: string }> {
  const authorized = clean(authorizedProjectId);
  const out: Array<{ id: string; name?: string; projectNr?: string }> = [];
  for (const row of Array.isArray(projects) ? projects : []) {
    const id = clean(row?.id);
    if (!id || id === authorized) continue;
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    const projectNr = typeof row?.projectNr === 'string' ? row.projectNr.trim() : '';
    out.push({
      id,
      ...(name ? { name } : {}),
      ...(projectNr ? { projectNr } : {}),
    });
  }
  return out;
}

/**
 * Which history entries may enter a CLOUD payload.
 *
 * A project-scoped grant may replay only entries produced under that project.
 * An untagged legacy entry is excluded: its absent tag cannot prove it belongs
 * to the project now on screen. Local turns have no egress boundary and keep
 * the full history; an explicitly portfolio-scoped cloud turn (no project id)
 * keeps it too, because that grant says "all projects".
 */
export function historyEntriesForEgress<T extends { projectId?: string }>(
  history: readonly T[],
  projectId: string | undefined,
  cloud: boolean
): T[] {
  if (!cloud || !clean(projectId)) return [...history];
  const wanted = clean(projectId);
  return history.filter((entry) => entry?.projectId === wanted);
}

/**
 * A rolling summary written while another project was open cannot be proved to
 * belong to this project, so a project-scoped cloud turn omits it.
 */
export function historySummaryForEgress(
  summary: string | undefined,
  historyProjectId: string | undefined,
  projectId: string | undefined,
  cloud: boolean
): string | undefined {
  if (!cloud || !clean(projectId)) return summary;
  return clean(historyProjectId) === clean(projectId) ? summary : undefined;
}
