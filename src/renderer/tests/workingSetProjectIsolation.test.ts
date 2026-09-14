/**
 * Stage 1G — project-switch state leakage.
 *
 * workingSet.ts's `listings` map carries ids "already looked up" for Atlas —
 * rendered as "use these exact ids directly ... never invent an id" — and an
 * explicit id is targetResolution's HIGHEST-priority signal, skipping
 * ambiguity checking entirely. `AgentController.getContext` cleared it only
 * on a CONVERSATION change, but the global chat panel (ChatInterface) uses
 * one CONSTANT conversationId across every project page — so listing
 * Project A's tasks, navigating to Project B, and asking about a
 * same-named task there could still offer Project A's stale id as "already
 * looked up", which an update could write to directly with no resolution
 * step to catch it.
 *
 * These tests drive the real AgentController.getContext + the real
 * workingSet module (recordListing/getWorkingSet), proving a project change
 * — even with the SAME conversationId — clears it, matching what a
 * conversation change already did.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (channel: string) => {
      if (channel === 'ai:getConversation') return null;
      return null;
    }),
    listen: async () => () => {},
  },
}));

const CONV = 'default-main-chat'; // MAIN_CHAT_CONVERSATION_ID — constant across every project page
const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';

beforeEach(() => {
  vi.resetModules();
});

describe('the working set clears on a project switch, not only a conversation switch', () => {
  it('reproduces the live risk: Project A ids do not survive into Project B, same conversation', async () => {
    const { agentController } = await import('../lib/agentController');
    const { recordListing, getWorkingSet } = await import('../lib/workingSet');

    // Turn 1: on Project A's page, list its tasks.
    await agentController.getContext(CONV, PROJECT_A);
    recordListing('task', [{ id: 'task-in-project-A', label: 'Kickoff fundur' }]);
    expect(getWorkingSet('task')).toHaveLength(1);

    // Turn 2: SAME conversationId (the global chat panel never varies it),
    // but the user has navigated to Project B.
    await agentController.getContext(CONV, PROJECT_B);

    // Project A's task id must not still be offered as "already looked up"
    // while the user is on Project B's page.
    expect(getWorkingSet('task')).toHaveLength(0);
  });

  it('still clears on a conversation change, unchanged behavior', async () => {
    const { agentController } = await import('../lib/agentController');
    const { recordListing, getWorkingSet } = await import('../lib/workingSet');

    await agentController.getContext('conv-1', PROJECT_A);
    recordListing('task', [{ id: 't1', label: 'X' }]);
    expect(getWorkingSet('task')).toHaveLength(1);

    await agentController.getContext('conv-2', PROJECT_A);
    expect(getWorkingSet('task')).toHaveLength(0);
  });

  it('does NOT clear when neither conversation nor project changed — same-turn stability', async () => {
    const { agentController } = await import('../lib/agentController');
    const { recordListing, getWorkingSet } = await import('../lib/workingSet');

    await agentController.getContext(CONV, PROJECT_A);
    recordListing('task', [{ id: 't1', label: 'X' }]);
    expect(getWorkingSet('task')).toHaveLength(1);

    // A second turn on the SAME conversation and SAME project must not wipe
    // ids recorded moments ago — this is the normal one-project workflow.
    await agentController.getContext(CONV, PROJECT_A);
    expect(getWorkingSet('task')).toHaveLength(1);
  });

  it('leaving a project for the dashboard (no project) also clears', async () => {
    const { agentController } = await import('../lib/agentController');
    const { recordListing, getWorkingSet } = await import('../lib/workingSet');

    await agentController.getContext(CONV, PROJECT_A);
    recordListing('task', [{ id: 't1', label: 'X' }]);
    expect(getWorkingSet('task')).toHaveLength(1);

    await agentController.getContext(CONV, undefined);
    expect(getWorkingSet('task')).toHaveLength(0);
  });
});
