/**
 * B2 BLOCKER-02 — one validated project identity.
 *
 * The review proved the cloud authorization and the payload could be resolved
 * from different fields: a standalone register page publishes its open project
 * as `surfaceProjectId`, while the controller built the snapshot from the route
 * `projectId`. On such a page the consent was bound to the surface project and
 * the snapshot was portfolio-wide.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  foreignProjectIdentities,
  historyEntriesForEgress,
  historySummaryForEgress,
  resolveTurnProjectScope,
} from '../lib/atlasRuntime/turnProjectScope';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const C = 'cccccccc-0000-4000-8000-00000000000c';

const projects = [
  { id: A, name: 'Alpha Distinguishable', projectNr: 'ALPHA-1' },
  { id: B, name: 'Bravo Distinguishable', projectNr: 'BRAVO-2' },
  { id: C, name: 'Charlie Distinguishable', projectNr: 'CHARLIE-3' },
];

describe('B2 BLOCKER-02 — resolveTurnProjectScope', () => {
  it('uses the route project when both route and a stale surface project exist', () => {
    const scope = resolveTurnProjectScope({
      routeProjectId: A,
      surfaceProjectId: B,
      projects,
    });
    expect(scope).toEqual({
      kind: 'project',
      id: A,
      name: 'Alpha Distinguishable',
      source: 'route',
    });
  });

  it('uses the surface project on a standalone register page with no route project', () => {
    const scope = resolveTurnProjectScope({
      surfaceProjectId: B,
      projects,
    });
    expect(scope.kind).toBe('project');
    expect(scope.kind === 'project' && scope.id).toBe(B);
    expect(scope.kind === 'project' && scope.source).toBe('surface');
  });

  it('a project the USER named wins over the open page (the operation is about it)', () => {
    const scope = resolveTurnProjectScope({
      namedProjectId: B,
      routeProjectId: A,
      surfaceProjectId: A,
      projects,
    });
    expect(scope.kind).toBe('project');
    expect(scope.kind === 'project' && scope.id).toBe(B);
    expect(scope.kind === 'project' && scope.source).toBe('named');
  });

  it('a typed Notebook operation’s selected project is authoritative', () => {
    const scope = resolveTurnProjectScope({
      operationProjectId: C,
      namedProjectId: B,
      routeProjectId: A,
      surfaceProjectId: A,
      projects,
    });
    expect(scope.kind).toBe('project');
    expect(scope.kind === 'project' && scope.id).toBe(C);
    expect(scope.kind === 'project' && scope.source).toBe('operation');
  });

  it('an explicit project that cannot be validated REFUSES — it never falls through to the portfolio', () => {
    const scope = resolveTurnProjectScope({
      routeProjectId: 'dddddddd-0000-4000-8000-00000000000d',
      surfaceProjectId: B,
      projects,
    });
    expect(scope).toEqual({
      kind: 'invalid',
      source: 'route',
      requested: 'dddddddd-0000-4000-8000-00000000000d',
    });
  });

  it('no project anywhere is an explicit portfolio scope, not an error', () => {
    expect(resolveTurnProjectScope({ projects })).toEqual({ kind: 'none', source: 'none' });
  });

  it('treats blank ids as absent rather than as a project named ""', () => {
    const scope = resolveTurnProjectScope({
      routeProjectId: '   ',
      surfaceProjectId: B,
      projects,
    });
    expect(scope.kind).toBe('project');
    expect(scope.kind === 'project' && scope.id).toBe(B);
  });

  it.each([
    ['Tasks', 'src/renderer/pages/Tasks.tsx'],
    ['RFIs', 'src/renderer/pages/RfiLog.tsx'],
    ['Risks', 'src/renderer/pages/RiskRegister.tsx'],
  ])('standalone %s publishes its open project and the resolver uses it', (_label, file) => {
    // The publisher half: the page tells the shared atlas context store which
    // project is open, so a standalone register page is not "no project".
    const source = readFileSync(resolve(process.cwd(), file), 'utf8');
    expect(source).toContain('store.setSurfaceProject(surfaceProject ?? null)');

    // The consumer half: no route project + a surface project resolves to that
    // project, never to the portfolio.
    const scope = resolveTurnProjectScope({ surfaceProjectId: B, projects });
    expect(scope.kind).toBe('project');
    expect(scope.kind === 'project' && scope.id).toBe(B);
    expect(scope.kind === 'project' && scope.source).toBe('surface');
  });
});

describe('B2 BLOCKER-02 — foreign project identity markers', () => {
  it('lists every other project, never the authorized one', () => {
    const foreign = foreignProjectIdentities(projects, A);
    expect(foreign.map((p) => p.id)).toEqual([B, C]);
    expect(foreign.find((p) => p.id === B)?.name).toBe('Bravo Distinguishable');
    expect(foreign.find((p) => p.id === B)?.projectNr).toBe('BRAVO-2');
  });

  it('returns no markers when the turn has no project scope', () => {
    expect(foreignProjectIdentities(projects, null)).toHaveLength(3);
    expect(foreignProjectIdentities([], A)).toEqual([]);
  });
});

describe('B2 BLOCKER-02 — history that may enter a cloud payload', () => {
  const history = [
    { role: 'user', content: 'A one', projectId: A },
    { role: 'assistant', content: 'A two', projectId: A },
    { role: 'user', content: 'B one', projectId: B },
    { role: 'assistant', content: 'legacy', projectId: undefined },
  ];

  it('replays only the authorized project’s turns on a project-scoped CLOUD turn', () => {
    const kept = historyEntriesForEgress(history, A, true);
    expect(kept.map((h) => h.content)).toEqual(['A one', 'A two']);
  });

  it('drops an untagged legacy turn rather than assuming it belongs here', () => {
    const kept = historyEntriesForEgress(history, B, true);
    expect(kept.map((h) => h.content)).toEqual(['B one']);
  });

  it('keeps the full history for a LOCAL turn or an explicitly portfolio-scoped cloud turn', () => {
    expect(historyEntriesForEgress(history, A, false)).toHaveLength(4);
    expect(historyEntriesForEgress(history, undefined, true)).toHaveLength(4);
  });

  it('withholds a rolling summary written under another project', () => {
    expect(historySummaryForEgress('summary A', A, A, true)).toBe('summary A');
    expect(historySummaryForEgress('summary A', A, B, true)).toBeUndefined();
    expect(historySummaryForEgress('summary A', undefined, B, true)).toBeUndefined();
    expect(historySummaryForEgress('summary A', A, B, false)).toBe('summary A');
  });
});
