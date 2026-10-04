/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0E: WORKING-SET PROJECT STAMP + RENDER GUARD.
 *
 * FROZEN FUTURE CONTRACT (architecture §14, Correction 16):
 *   The working set records the effective `projectId` it was built for, and the
 *   render seam renders NOTHING when the requested effective project differs
 *   from the stamp (and resets/clears it). "Caller discipline alone is
 *   insufficient — the render-time guard is the actual safety boundary."
 *
 * CURRENT v3.79.18 BEHAVIOUR (the defect):
 *   `workingSet.ts` keeps a module-level map with no project stamp and
 *   `renderWorkingSet(cap)` has no project parameter and no guard. The only
 *   thing preventing cross-project leakage is `agentController.getContext`
 *   calling `clearWorkingSet()` on a project change — caller discipline.
 *
 * This is a BEHAVIOURAL test of the REAL module. The future project argument is
 * expressed through a narrowed cast so `tsc` stays green on the baseline; the
 * real functions are driven exactly as production drives them.
 *
 * Expected green phase: Phase 2 (architecture §31).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  recordListing,
  renderWorkingSet,
  clearWorkingSet,
  WORKING_SET_CAP,
} from '../lib/workingSet';
import type { WorkingSetKind } from '../lib/workingSet';

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';

/**
 * The Stage-6 calling convention. Phase 2 adds the effective project to both
 * the recorder (the stamp) and the renderer (the guard). The casts keep this
 * probe compiling against today's single-argument signatures.
 */
type Stage6Record = (
  kind: WorkingSetKind,
  rows: Array<{ id?: unknown; label?: unknown }>,
  projectId?: string | null
) => void;
type Stage6Render = (cap: number, effectiveProjectId?: string | null) => string;

const recordForProject = recordListing as unknown as Stage6Record;
const renderForProject = renderWorkingSet as unknown as Stage6Render;

beforeEach(() => clearWorkingSet());

describe('working set — project stamp + render-time mismatch guard (RED — Phase 2)', () => {
  it('Project-A ids render NOTHING when the effective project is Project B', () => {
    recordForProject('task', [{ id: 'task-in-project-A', label: 'Kickoff fundur' }], PROJECT_A);

    // Deliberately do NOT clear: the render-time guard must be the boundary,
    // exactly the scenario caller discipline fails to cover.
    const out = renderForProject(WORKING_SET_CAP.cloud, PROJECT_B);

    expect(out, 'a foreign project id reached the prompt').toBe('');
    expect(out).not.toContain('task-in-project-A');
  });

  it('still renders its own project ids — the guard must not break the normal turn', () => {
    recordForProject('task', [{ id: 'task-in-project-A', label: 'Kickoff fundur' }], PROJECT_A);

    const out = renderForProject(WORKING_SET_CAP.cloud, PROJECT_A);
    expect(out).toContain('task-in-project-A');
  });
});
