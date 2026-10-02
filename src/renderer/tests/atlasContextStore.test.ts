/**
 * Stage 2 remediation — closing the originating surface invalidates grounding.
 *
 * The store is the surface's memory. When a row is deselected, a detail dialog
 * closes, or the page unmounts, the published object must be forgotten so it
 * cannot linger as a target. Clearing is KIND-SCOPED, so one register's unmount
 * never wipes another register's selection.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { useAtlasContextStore, readAtlasContextState } from '../store/useAtlasContextStore';
import { scopeTurnContext, groundedObjects } from '../lib/atlasRuntime/turnContext';

const A = 'project-a';
const risk = (id: string, source: 'open' | 'selected' = 'open') => ({
  kind: 'risk' as const,
  id,
  projectId: A,
  title: `Risk ${id}`,
  source,
});
const task = (id: string) => ({ kind: 'task' as const, id, projectId: A, title: `Task ${id}`, source: 'open' as const });

beforeEach(() => {
  const s = useAtlasContextStore.getState();
  s.clearKind('risk');
  s.clearKind('task');
  s.clearKind('rfi');
  s.setSurfaceProject(null);
});

describe('clearKind / clearCurrentObject', () => {
  it('clearCurrentObject forgets only the current object of one kind', () => {
    const s = useAtlasContextStore.getState();
    s.publishCurrentObject(risk('r1'));
    s.publishCurrentObject(task('t1'));
    s.clearCurrentObject('risk');

    const raw = readAtlasContextState();
    expect(raw.currentObjects.map((o) => o.kind)).toEqual(['task']);
  });

  it('clearKind forgets the current AND selected objects of that kind only', () => {
    const s = useAtlasContextStore.getState();
    s.publishCurrentObject(risk('r1'));
    s.setSelectedObjectsForKind('risk', [risk('r2', 'selected')]);
    s.publishCurrentObject(task('t1'));

    s.clearKind('risk');

    const raw = readAtlasContextState();
    expect(raw.currentObjects.map((o) => o.kind)).toEqual(['task']);
    expect(raw.selectedObjects).toEqual([]);
  });

  it('a cleared surface grounds NOTHING (no target survives the close)', () => {
    const s = useAtlasContextStore.getState();
    s.publishCurrentObject(risk('r1'));
    expect(groundedObjects(scopeTurnContext(readAtlasContextState(), A))).toHaveLength(1);

    s.clearKind('risk');
    const grounded = groundedObjects(scopeTurnContext(readAtlasContextState(), A));
    expect(grounded).toEqual([]);
  });

  it('the surface project is set and cleared with the surface', () => {
    const s = useAtlasContextStore.getState();
    s.setSurfaceProject(A);
    expect(useAtlasContextStore.getState().surfaceProjectId).toBe(A);
    s.setSurfaceProject(null);
    expect(useAtlasContextStore.getState().surfaceProjectId).toBeNull();
  });

  it('setSelectedObjectsForKind replaces only its own kind', () => {
    const s = useAtlasContextStore.getState();
    s.setSelectedObjectsForKind('risk', [risk('r1', 'selected')]);
    s.setSelectedObjectsForKind('task', [{ ...task('t1'), source: 'selected' }]);

    s.setSelectedObjectsForKind('risk', [risk('r9', 'selected')]);

    const byKind = Object.fromEntries(
      readAtlasContextState().selectedObjects.map((o) => [o.kind, o.id])
    );
    expect(byKind).toEqual({ risk: 'r9', task: 't1' });
  });
});
