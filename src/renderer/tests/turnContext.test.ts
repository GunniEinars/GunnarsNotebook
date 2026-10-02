/**
 * Stage 2 — deterministic deixis.
 *
 * "this / that / these / þetta / þessar" must resolve from APPLICATION state,
 * never from a model guess. These pin the four things that make that safe:
 *
 *   1. precedence (open beats selected, per kind);
 *   2. ambiguity is surfaced, never guessed;
 *   3. a project switch discards a cross-project referent (Risk A cannot stay
 *      authoritative in Project B);
 *   4. an object with no kind cannot be used as if it had one.
 *
 * Pure: no IPC, no store, no model.
 */

import { describe, it, expect } from 'vitest';
import {
  buildTurnContext,
  scopeTurnContext,
  resolveTurnObject,
  groundedObjects,
  resolveSelectedEvidence,
  renderTurnContextForPrompt,
  describeTurnContext,
  kindForRegisters,
  isProjectEligible,
  EMPTY_RAW_TURN_CONTEXT,
  REGISTER_KINDS,
  type RawTurnContextState,
  type TurnObject,
} from '../lib/atlasRuntime/turnContext';

const A = 'project-a';
const B = 'project-b';

const openRisk = (id: string, projectId = A): TurnObject => ({
  kind: 'risk',
  id,
  projectId,
  title: `Risk ${id}`,
  source: 'open',
});
const selectedTask = (id: string, projectId = A): TurnObject => ({
  kind: 'task',
  id,
  projectId,
  title: `Task ${id}`,
  source: 'selected',
});

const raw = (partial: Partial<RawTurnContextState>): RawTurnContextState => ({
  ...EMPTY_RAW_TURN_CONTEXT,
  ...partial,
});

describe('kindForRegisters', () => {
  it('maps a single register to its kind', () => {
    expect(kindForRegisters(new Set(['risk' as const]))).toBe('risk');
    expect(kindForRegisters(new Set(['rfi' as const]))).toBe('rfi');
    expect(kindForRegisters(new Set(['task' as const]))).toBe('task');
  });

  it('returns undefined for a compound or unmappable register set', () => {
    expect(kindForRegisters(new Set(['risk' as const, 'task' as const]))).toBeUndefined();
    expect(kindForRegisters(new Set(['project' as const]))).toBeUndefined();
    expect(kindForRegisters(new Set())).toBeUndefined();
  });

  it('only maps kinds the application can actually ground', () => {
    expect(REGISTER_KINDS.risk).toBe('risk');
    expect(REGISTER_KINDS.artifact).toBe('artifact');
    expect(REGISTER_KINDS.email).toBe('communication');
    expect(REGISTER_KINDS.project).toBeUndefined();
  });
});

describe('project scoping — a switch cannot leak a referent', () => {
  it('keeps an active-project object and drops a foreign-project one', () => {
    const scoped = scopeTurnContext(
      raw({ currentObjects: [openRisk('r1', A), openRisk('r2', B)] }),
      A
    );
    expect(scoped.currentObjects.map((o) => o.id)).toEqual(['r1']);
  });

  it('drops everything project-owned when a different project is active', () => {
    const scoped = scopeTurnContext(raw({ currentObjects: [openRisk('r1', A)] }), B);
    expect(scoped.currentObjects).toEqual([]);
  });

  it('treats an object with no project as eligible anywhere', () => {
    expect(isProjectEligible(undefined, A)).toBe(true);
    expect(isProjectEligible(undefined, undefined)).toBe(true);
    expect(isProjectEligible(A, B)).toBe(false);
  });

  it('FAILS CLOSED: no active project does NOT make a project-owned object eligible', () => {
    expect(isProjectEligible(A, undefined)).toBe(false);
    const scoped = scopeTurnContext(raw({ currentObjects: [openRisk('r1', A)] }), undefined);
    expect(scoped.currentObjects).toEqual([]);
  });

  it('still grounds a project-less object with no active project', () => {
    const scoped = scopeTurnContext(
      raw({ currentObjects: [{ kind: 'note', id: 'n1', source: 'open' }] }),
      undefined
    );
    expect(scoped.currentObjects.map((o) => o.id)).toEqual(['n1']);
  });
});

describe('precedence', () => {
  it('open beats selected for the requested kind', () => {
    const ctx = scopeTurnContext(
      raw({ currentObjects: [openRisk('open-risk')], selectedObjects: [openRisk('sel-risk')] }),
      A
    );
    const r = resolveTurnObject(ctx, { kind: 'risk' });
    expect(r.status).toBe('resolved');
    if (r.status === 'resolved') {
      expect(r.object.id).toBe('open-risk');
      expect(r.resolutionSource).toBe('open');
    }
  });

  it('the requested kind selects the right object when several are open', () => {
    const ctx = scopeTurnContext(
      raw({ currentObjects: [openRisk('risk-a'), selectedTask('task-b')] }),
      A
    );
    const task = resolveTurnObject(ctx, { kind: 'task' });
    expect(task.status).toBe('resolved');
    if (task.status === 'resolved') expect(task.object.id).toBe('task-b');

    const risk = resolveTurnObject(ctx, { kind: 'risk' });
    expect(risk.status).toBe('resolved');
    if (risk.status === 'resolved') expect(risk.object.id).toBe('risk-a');
  });

  it('a single selected object of the kind resolves', () => {
    const ctx = scopeTurnContext(raw({ selectedObjects: [selectedTask('only')] }), A);
    const r = resolveTurnObject(ctx, { kind: 'task' });
    expect(r.status).toBe('resolved');
    if (r.status === 'resolved') expect(r.resolutionSource).toBe('selected');
  });

  it('two selected rows of the kind are ambiguous, not guessed', () => {
    const ctx = scopeTurnContext(
      raw({ selectedObjects: [selectedTask('t1'), selectedTask('t2')] }),
      A
    );
    const r = resolveTurnObject(ctx, { kind: 'task' });
    expect(r.status).toBe('ambiguous');
    if (r.status === 'ambiguous') expect(r.candidates).toHaveLength(2);
  });
});

describe('the kindless "this"', () => {
  it('resolves when exactly one object is open/selected', () => {
    const ctx = scopeTurnContext(raw({ currentObjects: [openRisk('r1')] }), A);
    expect(resolveTurnObject(ctx).status).toBe('resolved');
  });

  it('is ambiguous when two different kinds are open', () => {
    const ctx = scopeTurnContext(
      raw({ currentObjects: [openRisk('r1'), selectedTask('t1')] }),
      A
    );
    const r = resolveTurnObject(ctx);
    expect(r.status).toBe('ambiguous');
  });

  it('is not-found when nothing is open or selected', () => {
    const r = resolveTurnObject(scopeTurnContext(EMPTY_RAW_TURN_CONTEXT, A));
    expect(r.status).toBe('not_found');
    if (r.status === 'not_found') expect(r.message).toMatch(/do not invent an id/i);
  });
});

describe('the open Work Product and evidence', () => {
  it('maps an open artifact onto an artifact object', () => {
    const ctx = buildTurnContext({
      activeProjectId: A,
      raw: EMPTY_RAW_TURN_CONTEXT,
      artifact: { id: 'art-1', projectId: A, title: 'Framkvæmdaáætlun' },
    });
    const r = resolveTurnObject(ctx, { kind: 'artifact' });
    expect(r.status).toBe('resolved');
    if (r.status === 'resolved') expect(r.object.id).toBe('art-1');
  });

  it('a decision_summary artifact also answers as a Decision', () => {
    const ctx = buildTurnContext({
      activeProjectId: A,
      raw: EMPTY_RAW_TURN_CONTEXT,
      artifact: { id: 'art-2', projectId: A, type: 'decision_summary' },
    });
    const r = resolveTurnObject(ctx, { kind: 'decision' });
    expect(r.status).toBe('resolved');
    if (r.status === 'resolved') expect(r.object.id).toBe('art-2');
  });

  it('a foreign-project artifact is not eligible after a switch', () => {
    const ctx = buildTurnContext({
      activeProjectId: B,
      raw: EMPTY_RAW_TURN_CONTEXT,
      artifact: { id: 'art-1', projectId: A },
    });
    expect(resolveTurnObject(ctx, { kind: 'artifact' }).status).toBe('not_found');
  });

  it('an artifact is not grounded when NO project is active (fail closed)', () => {
    const ctx = buildTurnContext({
      activeProjectId: undefined,
      raw: EMPTY_RAW_TURN_CONTEXT,
      artifact: { id: 'art-1', projectId: A },
    });
    expect(resolveTurnObject(ctx, { kind: 'artifact' }).status).toBe('not_found');
  });

  it('selected documents and images become evidence with canonical ids', () => {
    const ctx = buildTurnContext({
      activeProjectId: A,
      raw: EMPTY_RAW_TURN_CONTEXT,
      sourceDocuments: [
        { id: 'doc-1', name: 'Útboðsskjal', type: 'pdf' },
        { id: 'img-1', name: 'mynd.jpg', type: 'image' },
      ],
    });
    expect(resolveSelectedEvidence(ctx)).toHaveLength(2);
    expect(resolveSelectedEvidence(ctx, { kind: 'image' }).map((e) => e.id)).toEqual(['img-1']);
    expect(resolveSelectedEvidence(ctx, { kind: 'document' }).map((e) => e.id)).toEqual(['doc-1']);
  });

  it('groundedObjects yields one unambiguous object per kind', () => {
    const ctx = scopeTurnContext(
      raw({ currentObjects: [openRisk('r1')], selectedObjects: [selectedTask('t1')] }),
      A
    );
    const kinds = groundedObjects(ctx).map((o) => o.kind).sort();
    expect(kinds).toEqual(['risk', 'task']);
  });
});

describe('rendering and diagnostics', () => {
  it('renders the open object with its id and the honesty contract', () => {
    const ctx = scopeTurnContext(raw({ currentObjects: [openRisk('r1')] }), A);
    const text = renderTurnContextForPrompt(ctx);
    expect(text).toContain('## Current object on screen');
    expect(text).toContain('r1');
    expect(text).toMatch(/do NOT invent an id/i);
  });

  it('renders nothing when nothing is grounded', () => {
    expect(renderTurnContextForPrompt(scopeTurnContext(EMPTY_RAW_TURN_CONTEXT, A))).toBe('');
  });

  it('the diagnostic line carries kinds and counts, never a title or id', () => {
    const ctx = scopeTurnContext(
      raw({ currentObjects: [openRisk('secret-uuid')], selectedEvidence: [{ kind: 'image', id: 'img-9' }] }),
      A
    );
    const line = describeTurnContext(ctx);
    expect(line).toContain('open=[risk]');
    expect(line).toContain('evidence=1');
    expect(line).not.toContain('secret-uuid');
    expect(line).not.toContain('Risk secret-uuid');
    expect(line).not.toContain('img-9');
  });
});
