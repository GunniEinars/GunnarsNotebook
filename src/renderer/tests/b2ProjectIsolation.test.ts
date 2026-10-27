/**
 * B2 BLOCKER-01 — cross-project disclosure through the REAL executor.
 *
 * The review reproduced two failures that the old schema-derived guard could
 * not see:
 *
 *   • `whats_next` read every project's tasks/events and wrote a note into an
 *     arbitrary project while classified as a read;
 *   • `list_contacts` listed the whole address book with no `projectId`
 *     parameter, so a Project A grant carried Project B contacts into a
 *     follow-up cloud request.
 *
 * These tests drive `toolExecutor.execute()` (the ONE execution boundary) with
 * a mocked IPC transport. They assert the handler was never reached, not just
 * that the output was filtered afterwards, and they fail against the old
 * behaviour (no pre-execution classification, no text backstop).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';

const state = vi.hoisted(() => ({
  projects: [
    { id: 'aaaaaaaa-0000-4000-8000-00000000000a', name: 'Alpha Distinguishable', projectNr: 'ALPHA-1', status: 'active', lifecycle: 'active' },
    { id: 'bbbbbbbb-0000-4000-8000-00000000000b', name: 'Bravo Distinguishable', projectNr: 'BRAVO-2', status: 'active', lifecycle: 'active' },
  ],
  contacts: [
    { id: 'c-a', name: 'Alice Alpha', email: 'alice@alpha.example', company: 'Alpha', projectId: 'aaaaaaaa-0000-4000-8000-00000000000a' },
    { id: 'c-b', name: 'Bob Bravo', email: 'bob@bravo.example', company: 'Bravo', projectId: 'bbbbbbbb-0000-4000-8000-00000000000b' },
  ],
  tasks: [
    { id: 't-a', title: 'Alpha task', projectId: 'aaaaaaaa-0000-4000-8000-00000000000a', status: 'todo' },
    { id: 't-b', title: 'Bravo task', projectId: 'bbbbbbbb-0000-4000-8000-00000000000b', status: 'todo' },
  ],
}));

const invoked: Array<{ command: string; args: unknown }> = [];

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (command: string, args?: unknown) => {
      invoked.push({ command, args });
      if (command === 'project:list') return state.projects;
      if (command === 'project:get') {
        const id = (args as any)?.id ?? args;
        return state.projects.find((p) => p.id === id) ?? null;
      }
      if (command === 'contact:list') return state.contacts;
      if (command === 'task:list') {
        const filter = (args as any)?.projectId;
        return filter ? state.tasks.filter((t) => t.projectId === filter) : state.tasks;
      }
      if (command === 'event:list') return [];
      if (command === 'note:list') return [];
      if (command === 'communication_get') {
        return { id: (args as any)?.id, projectId: B, subject: 'Bravo mail', bodyText: 'Bravo body' };
      }
      return [];
    }),
    listen: vi.fn(async () => () => {}),
  },
}));

import { enforceCloudEgressScope, toolExecutor } from '../lib/toolExecutor';
import { classifiedToolNames, toolScopeFor } from '../lib/atlasRuntime/toolScope';

function commands(): string[] {
  return invoked.map((c) => c.command);
}
function callsOf(command: string): unknown[] {
  return invoked.filter((c) => c.command === command).map((c) => c.args);
}

const egressContext = {
  cloudEgressProjectId: A,
  cloudEgressProjectName: 'Alpha Distinguishable',
  cloudEgressForeignProjects: [
    { id: B, name: 'Bravo Distinguishable', projectNr: 'BRAVO-2' },
  ],
};

beforeEach(() => {
  invoked.length = 0;
});

describe('B2 BLOCKER-01 — a Project A cloud grant cannot execute a portfolio tool', () => {
  it.each(
    classifiedToolNames().filter((name) => toolScopeFor(name).kind === 'portfolio')
  )('refuses portfolio tool %s before execution', async (name) => {
    const result = await enforceCloudEgressScope({ name, args: {} } as any, egressContext as any);
    expect(result?.metadata?.notApplied).toBe(true);
    expect(result?.metadata?.outcomeCode).toBe('PROJECT_NOT_AUTHORIZED');
  });

  it('refuses list_contacts BEFORE the handler can read the address book', async () => {
    const result = await toolExecutor.execute({ name: 'list_contacts', args: {} } as any, egressContext as any);
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.outcomeCode).toBe('PROJECT_NOT_AUTHORIZED');
    expect(commands()).not.toContain('contact:list');
    expect(result.content).not.toContain('Bob Bravo');
  });

  it('refuses whats_next BEFORE it reads tasks/events or writes a plan note', async () => {
    const result = await toolExecutor.execute({ name: 'whats_next', args: {} } as any, egressContext as any);
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.outcomeCode).toBe('PROJECT_NOT_AUTHORIZED');
    expect(commands()).not.toContain('task:list');
    expect(commands()).not.toContain('event:list');
    expect(commands()).not.toContain('note:create');
    expect(commands()).not.toContain('note:update');
  });

  it('refuses an unclassified future tool (fail closed, never a permissive default)', async () => {
    const result = await toolExecutor.execute(
      { name: 'future_cross_project_read', args: {} } as any,
      egressContext as any
    );
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.outcomeCode).toBe('PROJECT_NOT_AUTHORIZED');
    expect(toolScopeFor('future_cross_project_read').kind).toBe('unknown');
  });

  it('refuses a read that explicitly names Project B', async () => {
    const result = await toolExecutor.execute(
      { name: 'list_tasks', args: { projectId: B } } as any,
      egressContext as any
    );
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.outcomeCode).toBe('PROJECT_NOT_AUTHORIZED');
    expect(commands()).not.toContain('task:list');
  });
});

describe('B2 BLOCKER-01 — a Project A grant binds and validates the project', () => {
  it('binds a project-scoped read with no argument to Project A', async () => {
    const result = await toolExecutor.execute(
      { name: 'list_tasks', args: {} } as any,
      egressContext as any
    );
    expect(result.metadata?.notApplied).not.toBe(true);
    expect(callsOf('task:list')).toEqual([{ projectId: A }]);
    expect(result.content).toContain('Alpha task');
    expect(result.content).not.toContain('Bravo task');
  });

  it('a target read whose row belongs to Project B is refused before its body can be sent', async () => {
    const result = await toolExecutor.execute(
      { name: 'read_communication', args: { id: 'comm-b' } } as any,
      egressContext as any
    );
    expect(result.metadata?.notApplied).toBe(true);
    expect(result.metadata?.outcomeCode).toBe('PROJECT_NOT_AUTHORIZED');
    expect(result.content).not.toContain('Bravo body');
  });

  it('a result that names another project is refused even when its metadata is silent', async () => {
    // `list_tasks` for Project A, but the mocked transport returns a foreign
    // title too. Metadata is empty; only the text backstop can catch it.
    const { cloudEgressResultMismatch } = await import('../lib/toolExecutor');
    const blocked = cloudEgressResultMismatch(
      { content: 'Found 2 task(s): Alpha task; Bravo Distinguishable task' },
      egressContext as any,
      'list_tasks'
    );
    expect(blocked?.metadata?.notApplied).toBe(true);
    expect(blocked?.metadata?.outcomeCode).toBe('PROJECT_NOT_AUTHORIZED');
  });

  it('does not flag the authorized project’s own name', async () => {
    const { cloudEgressResultMismatch } = await import('../lib/toolExecutor');
    const ok = cloudEgressResultMismatch(
      { content: 'Found 1 task(s): Alpha Distinguishable plan' },
      egressContext as any,
      'list_tasks'
    );
    expect(ok).toBeNull();
  });
});

describe('B2 BLOCKER-01 — whats_next no longer performs an undeclared project write', () => {
  it('returns the plan but never creates or updates a Today’s Plan note', async () => {
    // No `cloudEgressProjectId` = a local or explicitly portfolio-scoped turn.
    const result = await toolExecutor.execute({ name: 'whats_next', args: {} } as any, {} as any);
    expect(String(result.content)).toContain("Today's Plan");
    expect(commands()).not.toContain('note:create');
    expect(commands()).not.toContain('note:update');
  });
});
