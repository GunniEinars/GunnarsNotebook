/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0F: GENERATED LIVING-BRIEF PROSE IS NOT PERSISTED.
 *
 * FROZEN FUTURE CONTRACT (architecture §19, Correction 9):
 *   Generated living-brief prose is TRANSIENT, ON-DEMAND and NOT PERSISTED.
 *   New generated `overview` / `currentStatus` / `counts` / `phase` copies are
 *   NOT written back into `project_briefs` or localStorage; canonical counts and
 *   phase derive at read time. No `project_briefs` ALTER TABLE.
 *
 * CURRENT v3.79.18 BEHAVIOUR (the defect):
 *   Every generated update path (`initializeBrief`, `refreshFromCurrentData`,
 *   `updateWithMeeting`, `updateWithScaffold`) funnels through
 *   `saveToStorage()` → `localStorage.setItem('gunnars_notebook_briefs')` +
 *   `project_brief_save` IPC.
 *
 * This drives the REAL `refreshFromCurrentData` path with the model and IPC
 * mocked, proves generated prose was produced, and then asserts the FUTURE
 * contract — so it is RED today.
 *
 * Expected green phase: Phase 5 (architecture §31).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const invoke = vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => undefined);
const executeChatRequest = vi.fn(async (_prompt: string) => ({
  content: 'OVERVIEW: nýtt yfirlit úr gögnum\nSTATUS: í vinnslu',
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args?: unknown) => invoke(command, args),
    listen: async () => () => {},
  },
}));

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    executeChatRequest: (prompt: string) => executeChatRequest(prompt),
  },
}));

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.resetModules();
});

describe('living brief — generated prose must not persist (RED — Phase 5)', () => {
  it('refreshFromCurrentData produces generated prose and does NOT persist it', async () => {
    const { LivingProjectBrief } = await import('../lib/livingProjectBrief');
    const brief = LivingProjectBrief.getInstance();
    await brief.initializeBrief(PROJECT, 'Menningarhúsið');
    await tick(); // let the initial template's fire-and-forget DB save settle
    invoke.mockClear();
    localStorage.removeItem('gunnars_notebook_briefs');

    const refreshed = await brief.refreshFromCurrentData(
      PROJECT,
      [{ title: 'Steypuvinna', status: 'todo', tags: [] }] as any,
      []
    );
    await tick();

    // Non-vacuity: the refresh genuinely produced generated prose.
    expect(refreshed?.overview).toContain('nýtt yfirlit');

    // Contract: none of it may be persisted.
    const persistedToDb = invoke.mock.calls.some(([command]) => command === 'project_brief_save');
    expect(persistedToDb, 'generated brief prose was written to project_briefs').toBe(false);
    expect(
      localStorage.getItem('gunnars_notebook_briefs'),
      'generated brief prose was written to localStorage'
    ).toBeNull();
  });
});
