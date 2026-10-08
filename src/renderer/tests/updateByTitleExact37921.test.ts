/**
 * A11 (v3.79.21) — Part 10: the EXACT reported update-by-title phrasings,
 * driven end-to-end through the real executor.
 *
 * The v3.79.20 routing already resolves a row whose TITLE contains a
 * document-section word (`hlutinn`) or a document-like code (`V02`, `op 1`) as a
 * canonical register row, not an Artifact turn — that is pinned in
 * `capabilityRegisterRouting37920.test.ts`. What was missing is a single test
 * that runs the user's literal sentence through the executor and proves it
 * updates exactly one canonical task, scoped to the named project, keeping the
 * quoted title and setting priority=high. This pins the COMBINATION.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { routeCapability } from '../lib/atlasRuntime/capability';
import { classifyTurn } from '../lib/atlasRuntime/intent';

interface Row {
  id: string;
  title: string;
  projectId: string;
  priority: string;
  updatedAt: number;
}

const TITLE = 'V02 - Ákveða hvað verður um hlutinn merktan Can við op 1';
const DECOY_TITLE = 'D01 - Annað verkefni';
const PROJECT = 'G9 - Ölgerðin';
const PROJECT_ID = '9f000000-0000-4000-8000-000000000009';

let tasks: Row[] = [];
let projects: Array<{ id: string; name: string; updatedAt: number }> = [];
let clock = 1000;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'task:list':
      if (args?.projectId) return tasks.filter((t) => t.projectId === args.projectId);
      return [...tasks];
    case 'project:list':
      return [...projects];
    case 'task:update': {
      const row = tasks.find((t) => t.id === args.id);
      if (!row) return null;
      Object.assign(row, args.data);
      row.updatedAt = ++clock;
      return { ...row };
    }
    case 'task:get':
      return tasks.find((t) => t.id === args) ?? null;
    default:
      return null;
  }
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, { mutationAuthority: testAuthority(['update_task', 'create_task']), ...(ctx ?? {}) });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

const TASK_ID = 'aaaa0001-0000-4000-8000-000000000001';
const DECOY_ID = 'aaaa0002-0000-4000-8000-000000000002';

const ICELANDIC =
  "Í G9 - Ölgerðin: breyttu forgangi á verkefninu 'V02 - Ákveða hvað verður um hlutinn merktan Can við op 1' í high.";
const ENGLISH =
  "Update the task 'V02 - Ákveða hvað verður um hlutinn merktan Can við op 1' in G9 - Ölgerðin: set priority to high.";

/**
 * A faithful user-turn context: the user's message NAMED the project, so a
 * real turn sets `namedProjectId` (derived from this message) — which is what
 * the v3.79.20 project-write-authority check requires. The model's own
 * `_projectName` argument is deliberately NOT authority on its own.
 */
const turnContext = (rawUserMessage: string) =>
  ({ rawUserMessage, namedProjectId: PROJECT_ID, namedProjectName: PROJECT } as any);

beforeEach(() => {
  clock = 1000;
  projects = [{ id: PROJECT_ID, name: PROJECT, updatedAt: 1 }];
  tasks = [
    { id: TASK_ID, title: TITLE, projectId: PROJECT_ID, priority: 'medium', updatedAt: 100 },
    { id: DECOY_ID, title: DECOY_TITLE, projectId: PROJECT_ID, priority: 'low', updatedAt: 101 },
  ];
  invoke.mockClear();
});

describe('exact update-by-title phrasings resolve a canonical TASK (routing)', () => {
  it.each([
    ['Icelandic', ICELANDIC],
    ['English', ENGLISH],
  ])('%s', (_name, message) => {
    const decision = routeCapability(message, classifyTurn(message), {});
    expect(['create_canonical_records', 'update_canonical_records']).toContain(decision.target);
    expect(decision.artifact, 'must not be treated as a document turn').toBeUndefined();
  });
});

describe('exact update-by-title phrasings update exactly one canonical task', () => {
  it('Icelandic — priority=high, quoted title kept, decoy untouched', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        name: 'update_task',
        args: { targetName: TITLE, _projectName: PROJECT, priority: 'high' },
      } as any,
      turnContext(ICELANDIC)
    );

    expect(res.content, res.content).toContain('Updated');
    const target = tasks.find((t) => t.id === TASK_ID)!;
    expect(target.priority).toBe('high');
    // A lookup title is a selector, never a rename.
    expect(target.title).toBe(TITLE);

    const decoy = tasks.find((t) => t.id === DECOY_ID)!;
    expect(decoy.priority).toBe('low');
    expect(decoy.title).toBe(DECOY_TITLE);
    expect(tasks.filter((t) => t.priority === 'high')).toHaveLength(1);
  });

  it('English — priority=high, quoted title kept, decoy untouched', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        name: 'update_task',
        args: { targetName: TITLE, _projectName: PROJECT, priority: 'high' },
      } as any,
      turnContext(ENGLISH)
    );

    expect(res.content, res.content).toContain('Updated');
    const target = tasks.find((t) => t.id === TASK_ID)!;
    expect(target.priority).toBe('high');
    expect(target.title).toBe(TITLE);
    expect(tasks.find((t) => t.id === DECOY_ID)!.priority).toBe('low');
  });

  it('refuses when the quoted title matches no task (nothing changed)', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const before = tasks.map((t) => ({ ...t }));
    const res = await withAuth(toolExecutor, 
      {
        name: 'update_task',
        args: { targetName: 'V99 - Ekki til', _projectName: PROJECT, priority: 'high' },
      } as any,
      turnContext('breyttu forgangi á verkefninu V99 - Ekki til í G9 - Ölgerðin í high')
    );
    expect(res.content).toMatch(/Nothing was changed/);
    expect(tasks).toEqual(before);
  });
});
