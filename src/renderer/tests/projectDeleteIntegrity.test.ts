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
 * Every assertion here drives the REAL toolExecutor.execute() against a
 * mocked tauriAdapter that returns the rows-affected shape the real Rust
 * command now returns — never against the source text of the handler.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

let projects: Array<{ id: string; name: string }>;
let deleteReturnValue: number;
const deleteCalls: string[] = [];

const invoke = vi.fn(async (channel: string, args: any) => {
  if (channel === 'project:list') return [...projects];
  if (channel === 'project:get') return projects.find((p) => p.id === args) ?? null;
  if (channel === 'project:delete') {
    deleteCalls.push(args);
    return deleteReturnValue;
  }
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  projects = [{ id: 'proj-real', name: 'Menningarhúsið' }];
  deleteCalls.length = 0;
  invoke.mockClear();
});

describe('delete_project consults the real rows-affected count, not just "did it throw"', () => {
  it('does not claim success when project:delete reports zero rows affected', async () => {
    deleteReturnValue = 0;
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute({
      id: 'x',
      name: 'delete_project',
      args: { id: 'proj-real' },
    });
    expect(deleteCalls).toEqual(['proj-real']); // the call really happened
    expect(res.content).not.toMatch(/Successfully deleted/);
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('reports success, with no notApplied flag, when a row genuinely was deleted', async () => {
    deleteReturnValue = 1;
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute({
      id: 'x',
      name: 'delete_project',
      args: { id: 'proj-real' },
    });
    expect(res.content).toMatch(/Successfully deleted project/);
    expect(res.metadata?.notApplied).toBeUndefined();
  });

  it('refuses with notApplied when the named project cannot be found — no delete attempted', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute({
      id: 'x',
      name: 'delete_project',
      args: { name: 'Nonexistent Project' },
    });
    expect(deleteCalls).toEqual([]); // never reached project:delete at all
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(res.metadata?.notApplied).toBe(true);
  });
});
