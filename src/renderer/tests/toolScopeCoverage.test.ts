/**
 * B2 project isolation — the tool-scope classification must be COMPLETE.
 *
 * The review's remaining risk was a manually maintained boundary that silently
 * becomes incomplete: a future read tool with no `projectId` parameter would
 * pass the old schema-derived check and return another project's rows.
 *
 * This guard enumerates the LIVE catalogue (`getChatTools()` +
 * `getLocalChatTools()`, the two pools an Atlas turn can draw from) and fails
 * on any tool that has not been classified. It also checks the classification
 * against the ONE write predicate, so a tool cannot be listed as a read while
 * the rest of the app treats it as a write (the `whats_next` shape).
 *
 * Adding a tool therefore has a deliberate, visible step: classify its data
 * scope here, or the suite fails. At runtime an unclassified tool still fails
 * closed (`toolScopeFor` → `unknown`), so a missed step cannot become an egress.
 */
import { describe, expect, it } from 'vitest';

import { getChatTools, getLocalChatTools } from '../lib/toolSchemas';
import { isWriteOperationName } from '../lib/writePredicate';
import {
  SIDE_EFFECT_READS,
  classifiedToolNames,
  isToolScopeClassified,
  toolScopeFor,
} from '../lib/atlasRuntime/toolScope';

function advertised(): Map<string, { hasProjectId: boolean }> {
  const out = new Map<string, { hasProjectId: boolean }>();
  for (const tool of [...getChatTools(), ...getLocalChatTools()]) {
    const name = String(tool.function.name);
    const props = (tool.function.parameters as any)?.properties ?? {};
    out.set(name, { hasProjectId: !!props.projectId });
  }
  return out;
}

describe('B2 tool-scope classification is complete and internally consistent', () => {
  it('classifies EVERY advertised chat/local tool', () => {
    const missing = [...advertised().keys()].filter((name) => !isToolScopeClassified(name));
    expect(
      missing,
      'classify each in atlasRuntime/toolScope.ts: project / portfolio / global / target'
    ).toEqual([]);
  });

  it('has no stale classification for a tool that is no longer advertised', () => {
    const live = advertised();
    const stale = classifiedToolNames().filter((name) => !live.has(name));
    expect(stale, 'remove the classification or re-advertise the tool').toEqual([]);
  });

  it('a schema `projectId` parameter always means a PROJECT-scoped tool', () => {
    const wrong: string[] = [];
    for (const [name, meta] of advertised()) {
      if (!meta.hasProjectId) continue;
      const scope = toolScopeFor(name);
      if (scope.kind !== 'project') wrong.push(`${name}: ${scope.kind}`);
    }
    expect(wrong).toEqual([]);
  });

  it('write classifications agree with the ONE write predicate', () => {
    const wrong: string[] = [];
    for (const name of classifiedToolNames()) {
      const scope = toolScopeFor(name);
      const predicateSaysWrite = isWriteOperationName(name);
      if (scope.effect === 'write' && !predicateSaysWrite) {
        // `start_jarvis_workflow` creates a durable run but is deliberately a
        // planning read for the sandbox/claim gates (its actions are gated
        // separately). It is an egress-scoped WRITE here because it must be
        // bound to the authorised project.
        if (name === 'start_jarvis_workflow') continue;
        wrong.push(`${name}: classified write, predicate says read`);
      }
      if (scope.effect === 'read' && predicateSaysWrite) {
        wrong.push(`${name}: classified read, predicate says write`);
      }
      if (scope.effect === 'read' && SIDE_EFFECT_READS.has(name) === false) {
        // Nothing to assert for ordinary reads; this branch documents that
        // side-effect reads are the explicit exception, never a silent one.
      }
    }
    expect(wrong).toEqual([]);
  });

  it('documents the side-effect reads instead of hiding them', () => {
    for (const name of SIDE_EFFECT_READS) {
      expect(isToolScopeClassified(name), name).toBe(true);
      expect(toolScopeFor(name).effect, name).toBe('read');
      expect(isWriteOperationName(name), name).toBe(false);
    }
  });

  it('classifies the exact tools the review proved were outside the boundary', () => {
    for (const name of [
      'whats_next',
      'list_contacts',
      'list_projects',
      'check_calendar',
      'global_search',
      'get_dashboard_insights',
      'autonomous_list_goals',
    ]) {
      expect(toolScopeFor(name).kind, name).toBe('portfolio');
    }
    // A mailbox read/analysis is project-scoped when the turn is: the executor
    // binds projectId, and the handler filters the provider result locally before
    // anything enters the cloud request.
    for (const name of [
      'fetch_inbox',
      'review_communications',
      'list_tasks',
      'list_rfis',
      'list_risks',
      'list_events',
      'list_notes',
    ]) {
      expect(toolScopeFor(name).kind, name).toBe('project');
    }
    // Project-scoped form: it lists only the notebooks linked to the authorized
    // project. The global catalogue remains reachable only on a non-project
    // (portfolio/local) turn, where the egress gate does not bind it.
    expect(toolScopeFor('list_knowledge_bases').kind).toBe('project');
    expect(toolScopeFor('read_communication').kind).toBe('target');
    expect(toolScopeFor('web_search').kind).toBe('global');
  });

  it('an unadvertised / future tool is UNKNOWN and fails closed', () => {
    expect(isToolScopeClassified('future_cross_project_read')).toBe(false);
    expect(toolScopeFor('future_cross_project_read').kind).toBe('unknown');
  });
});
