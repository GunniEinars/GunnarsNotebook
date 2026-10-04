/**
 * ATLAS RUNTIME STAGE 6 — PHASE 2: WORKING-SET PROJECT STAMP + RENDER GUARD.
 *
 * FROZEN CONTRACT (architecture §14, Correction 16):
 *   The working set records the effective `projectId` it was built for, and the
 *   render seam renders NOTHING when the requested effective project differs
 *   from the stamp (and resets/clears it). "Caller discipline alone is
 *   insufficient — the render-time guard is the actual safety boundary."
 *
 * Before Phase 2 (v3.79.18) `renderWorkingSet(cap)` had no project parameter and
 * no guard; the only thing preventing cross-project leakage was the caller
 * calling `clearWorkingSet()`. The guard tests below were RED and are GREEN now.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  recordListing,
  recordCreated,
  renderWorkingSet,
  clearWorkingSet,
  setWorkingSetProject,
  getWorkingSet,
  WORKING_SET_CAP,
} from '../lib/workingSet';

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';
const CAP = WORKING_SET_CAP.cloud;

beforeEach(() => clearWorkingSet());

describe('working set — project stamp + render-time mismatch guard (GREEN — Phase 2)', () => {
  // A — a same-project id is INCLUDED.
  it('A. Project-A ids render under Project A', () => {
    recordListing('task', [{ id: 'task-in-project-A', label: 'Kickoff fundur' }], PROJECT_A);

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).toContain('task-in-project-A');
    expect(out).toContain('Kickoff fundur');
  });

  // B — a foreign id renders NOTHING even without an explicit clear.
  it('B. Project-A ids render NOTHING under Project B without an explicit clear', () => {
    recordListing('task', [{ id: 'task-in-project-A', label: 'Kickoff fundur' }], PROJECT_A);

    // Deliberately do NOT clear: the render-time guard must be the boundary,
    // exactly the scenario caller discipline fails to cover.
    const out = renderWorkingSet(CAP, PROJECT_B);

    expect(out, 'a foreign project id reached the prompt').toBe('');
    expect(out).not.toContain('task-in-project-A');
  });

  // C — the explicit project setter clears on a change.
  it('C. an explicit project change clears the previous project set', () => {
    setWorkingSetProject(PROJECT_A);
    recordListing('task', [{ id: 'task-in-project-A', label: 'Kickoff fundur' }]);
    expect(getWorkingSet('task')).toHaveLength(1);

    setWorkingSetProject(PROJECT_B);
    expect(getWorkingSet('task'), 'A state must be cleared on B').toHaveLength(0);
    expect(renderWorkingSet(CAP, PROJECT_B)).toBe('');
  });

  // D — a legacy/unstamped entry fails closed under a project-aware render.
  it('D. an unstamped/legacy entry renders NOTHING under an active project', () => {
    // No project declared and none passed → the entry is unstamped.
    recordListing('task', [{ id: 'legacy-id', label: 'Legacy' }]);

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out, 'an unstamped id must not be assumed to belong to Project A').toBe('');
    expect(out).not.toContain('legacy-id');
  });

  // E — no active project: project-stamped ids render NOTHING.
  it('E. project-stamped ids render NOTHING when no effective project is active', () => {
    recordListing('task', [{ id: 'task-in-project-A', label: 'Kickoff fundur' }], PROJECT_A);

    expect(renderWorkingSet(CAP, undefined)).toBe('');
    expect(renderWorkingSet(CAP, null)).toBe('');
    expect(renderWorkingSet(CAP, '')).toBe('');
  });

  // F — a mismatched render drops the recall aid; it cannot leak later.
  it('F. a mismatched render resets the stale set — it cannot resurrect or leak', () => {
    recordListing('task', [{ id: 'task-in-project-A', label: 'Kickoff fundur' }], PROJECT_A);

    expect(renderWorkingSet(CAP, PROJECT_B)).toBe('');
    // The stale set was DROPPED, not merely skipped: a later render under B
    // cannot surface it by accident.
    expect(getWorkingSet('task')).toHaveLength(0);
    expect(renderWorkingSet(CAP, PROJECT_B)).toBe('');
    // The recall aid has no path to canonical state or target resolution: it
    // returns a prompt fragment and nothing else.
    expect(typeof renderWorkingSet(CAP, PROJECT_B)).toBe('string');
  });

  // H (M2) — the complementary case: an unstamped/legacy entry with NO active
  // project MAY render (this is the deliberately preserved non-project caller
  // semantics; the guard is NOT broadened beyond it).
  it('H. an unstamped/legacy entry may render when no project is active', () => {
    recordListing('task', [{ id: 'legacy-id', label: 'Legacy' }]);

    expect(renderWorkingSet(CAP, undefined)).toContain('legacy-id');
    expect(renderWorkingSet(CAP, null)).toContain('legacy-id');
    expect(renderWorkingSet(CAP, '')).toContain('legacy-id');
  });

  it('H2. an unstamped/legacy entry still renders NOTHING under an active project', () => {
    recordListing('task', [{ id: 'legacy-id', label: 'Legacy' }]);

    expect(renderWorkingSet(CAP, PROJECT_A)).toBe('');
  });

  // G — normal same-project behaviour is intact.
  it('G. normal same-project listing and creation still render', () => {
    setWorkingSetProject(PROJECT_A);
    recordListing('task', [{ id: 'task-1', label: 'Verkþáttur' }]);
    recordCreated('task', 'task-2', 'Nýtt verk');

    const out = renderWorkingSet(CAP, PROJECT_A);
    expect(out).toContain('task-1');
    expect(out).toContain('task-2');
    expect(out).toContain('Verkþáttur');
    expect(out).toContain('Nýtt verk');
  });

  it('stamps entries with the effective project so the guard can compare', () => {
    recordListing('task', [{ id: 'task-in-project-A', label: 'Kickoff fundur' }], PROJECT_A);
    expect(getWorkingSet('task')[0].projectId).toBe(PROJECT_A);
  });
});
