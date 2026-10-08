/**
 * Stage 2C (N10) — `delete_project`'s tool handler read the exception-or-not
 * shape, not the rows-affected count `project:delete` returns (Stage 1I).
 * Calling it on a project id that no longer exists — a double-click race, a
 * stale id offered by the working set, an id already deleted a moment ago —
 * threw no error, so the handler always replied "Successfully deleted
 * project", violating the same wasApplied() contract Stage 1I fixed for
 * task/note/transmittal/contact deletes. Two other early-return paths in the
 * same case block ("could not find project…") also lacked the
 * `metadata.notApplied` flag and the "Nothing was changed." sentence
 * `wasApplied()` reads.
 *
 * Every assertion here drives the REAL withAuth(toolExecutor, ) against a
 * mocked tauriAdapter that returns the rows-affected shape the real Rust
 * command now returns — never against the source text of the handler.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJ = '11111111-1111-4111-8111-111111111111';
let projects: Array<{ id: string; name: string }>;
let deleteReturnValue: number;
const deleteCalls: string[] = [];

const invoke = vi.fn(async (channel: string, args: any) => {
  if (channel === 'project:list') return [...projects];
  if (channel === 'project:get') {
    const id = typeof args === 'string' ? args : args?.id;
    return projects.find((p) => p.id === id) ?? null;
  }
  if (channel === 'project:delete') {
    deleteCalls.push(typeof args === 'string' ? args : args?.id);
    // A real delete removes the row; the handler now reads it back absent.
    if (deleteReturnValue > 0) {
      const id = typeof args === 'string' ? args : args?.id;
      projects = projects.filter((p) => p.id !== id);
    }
    return deleteReturnValue;
  }
  return null;
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, { mutationAuthority: testAuthority(['delete_project']), ...(ctx ?? {}) });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  projects = [{ id: PROJ, name: 'Menningarhúsið' }];
  deleteCalls.length = 0;
  invoke.mockClear();
});

describe('delete_project consults the real rows-affected count, not just "did it throw"', () => {
  it('does not claim success when project:delete reports zero rows affected', async () => {
    deleteReturnValue = 0;
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, {
      id: 'x',
      name: 'delete_project',
      args: { id: PROJ },
    });
    expect(deleteCalls).toEqual([PROJ]); // the call really happened
    expect(res.content).not.toMatch(/Successfully deleted/);
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('reports success, with no notApplied flag, when a row genuinely was deleted', async () => {
    deleteReturnValue = 1;
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, {
      id: 'x',
      name: 'delete_project',
      args: { id: PROJ },
    });
    // The verified wording is the safe-delete contract: it names the row and
    // only reads as deleted after a read-back proves it is gone.
    expect(res.content).toMatch(/^Deleted project /);
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.metadata?.deleted).toBe(true);
    expect(projects.some((p) => p.id === PROJ)).toBe(false);
  });

  it('refuses with notApplied when the named project cannot be found — no delete attempted', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, {
      id: 'x',
      name: 'delete_project',
      args: { name: 'Nonexistent Project' },
    });
    expect(deleteCalls).toEqual([]); // never reached project:delete at all
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(res.metadata?.notApplied).toBe(true);
  });
});
