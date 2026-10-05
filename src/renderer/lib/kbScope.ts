/**
 * ATLAS RUNTIME STAGE 6 — PHASE 6: KB RETRIEVAL SCOPE.
 *
 * SCOPE BEFORE RANKING. This module is the ONE structural resolver for the
 * question "which knowledge bases may this retrieval touch at all?" It runs
 * BEFORE any semantic/keyword/vector scoring, so a foreign project's document
 * is never a candidate — it cannot be ranked, cannot starve an in-project result
 * and cannot leak its metadata.
 *
 * The four resolutions (§23, Correction 11):
 *   • `project`                    — the KBs canonically linked to ONE project.
 *   • `explicit_selected_documents`— the caller/contract named exact KB ids. This
 *                                    is the ONLY route that may cross folders or
 *                                    projects, and it does so because the user
 *                                    explicitly selected those sources. It never
 *                                    broadens to the neighbouring folder.
 *   • `explicit_global_reference`  — the calling contract explicitly allows the
 *                                    global/reference library (a scope flag). A
 *                                    missing `projectId` does NOT imply this.
 *   • `none`                       — no project, no selection, no explicit global
 *                                    intent: NOTHING may be searched. Fail closed.
 *
 * There is deliberately no fallback to "all knowledge bases". The previous
 * `autoDetectKbIds(undefined)` returned `knowledgebase:list` (every KB) whenever
 * the caller had no project, which is the implicit cross-project search this
 * phase removes.
 *
 * Reads only; it invents no KB id and creates no second document authority.
 */

import { tauriAdapter } from './tauriAdapter';

export type KbScopeKind =
  | 'project'
  | 'explicit_selected_documents'
  | 'explicit_global_reference'
  | 'none';

export interface KbScopeRequest {
  /** The canonical project the retrieval is for, when there is one. */
  projectId?: string | null;
  /** Explicitly selected KB ids (a user/contract selection). */
  kbIds?: readonly string[] | null;
  /**
   * An EXPLICIT contract signal that the global/reference library may be used.
   * Absent is the same as false: a missing project is never global intent.
   */
  allowGlobalReference?: boolean;
}

export interface KbScopeResolution {
  kind: KbScopeKind;
  projectId: string | null;
  /** The KB ids retrieval is allowed to touch. Empty for `none`. */
  kbIds: string[];
  /** Diagnostics only — never rendered into a prompt. */
  reason: string;
}

function uniqueIds(values: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '' && !out.includes(value)) {
      out.push(value);
    }
  }
  return out;
}

function kbIdOf(row: unknown): unknown {
  if (!row || typeof row !== 'object') return null;
  const kb = row as Record<string, unknown>;
  return kb.id ?? kb.knowledgeBaseId ?? kb.knowledge_base_id;
}

/** Enumerate the KBs canonically linked to one project. */
export async function listProjectKbIds(projectId: string): Promise<string[]> {
  const linked = await tauriAdapter.invoke<unknown[]>('project:getLinkedKnowledgeBases', {
    id: projectId,
  });
  if (!Array.isArray(linked)) return [];
  return uniqueIds(linked.map(kbIdOf));
}

/** Enumerate every knowledge base. GLOBAL scope only — never a default. */
export async function listAllKbIds(): Promise<string[]> {
  const all = await tauriAdapter.invoke<unknown[]>('knowledgebase:list', undefined);
  if (!Array.isArray(all)) return [];
  return uniqueIds(all.map(kbIdOf));
}

/**
 * Resolve the allowed candidate scope BEFORE retrieval. Fail closed: anything
 * the caller did not explicitly authorise resolves to `none` with no kbIds.
 */
export async function resolveKbScope(request: KbScopeRequest): Promise<KbScopeResolution> {
  const explicit = uniqueIds(request.kbIds ?? []);
  if (explicit.length > 0) {
    return {
      kind: 'explicit_selected_documents',
      projectId: typeof request.projectId === 'string' && request.projectId.trim() !== ''
        ? request.projectId
        : null,
      kbIds: explicit,
      reason: 'explicitly selected knowledge bases',
    };
  }

  const projectId =
    typeof request.projectId === 'string' && request.projectId.trim() !== ''
      ? request.projectId
      : null;
  if (projectId) {
    const kbIds = await listProjectKbIds(projectId);
    return {
      kind: 'project',
      projectId,
      kbIds,
      reason:
        kbIds.length > 0
          ? 'knowledge bases linked to the project'
          : 'project has no linked knowledge bases',
    };
  }

  if (request.allowGlobalReference === true) {
    const kbIds = await listAllKbIds();
    return {
      kind: 'explicit_global_reference',
      projectId: null,
      kbIds,
      reason: 'explicit global/reference scope',
    };
  }

  return {
    kind: 'none',
    projectId: null,
    kbIds: [],
    reason: 'no project and no explicit selection',
  };
}
