/**
 * Stage 3 — the conversation-scoped durable owner for structured workflow
 * continuity. `assistant/workingMemory` already is the conversation-keyed,
 * app_state-backed, TTL'd record; the workflow state is a bounded field on it.
 * These tests prove the transport, the clear semantics and the fail-closed TTL.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

let appState: Record<string, string> = {};

const invoke = vi.fn(async (command: string, args: any) => {
  if (command === 'appState:get') return appState[args?.key] ?? null;
  if (command === 'appState:set') {
    appState[args.key] = args.value;
    return undefined;
  }
  if (command === 'appState:delete') {
    delete appState[args.key];
    return undefined;
  }
  return null;
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => invoke(command, args),
    listen: async () => () => {},
  },
}));

const KEY = 'assistant_focus_v1:conv-1';

beforeEach(() => {
  appState = {};
  invoke.mockClear();
});

async function loadWorkflow() {
  const { loadWorkflowState } = await import('../lib/assistant/workingMemory');
  return loadWorkflowState('conv-1');
}

async function saveWorkflow(state: any) {
  const { saveWorkflowState } = await import('../lib/assistant/workingMemory');
  return saveWorkflowState('conv-1', state);
}

async function makeState() {
  const { emptyWorkflowState, recordProposalSet } = await import('../lib/atlasRuntime/workflowContinuity');
  const { state } = recordProposalSet(emptyWorkflowState(1000), {
    kind: 'rfi',
    projectId: 'p1',
    items: [{ kind: 'rfi', title: 'A', payload: { subject: 'A' } }],
    now: 1000,
  });
  return state;
}

describe('Stage 3 — workflow persistence', () => {
  it('round-trips the workflow state through app_state', async () => {
    const state = await makeState();
    expect(await saveWorkflow(state)).toBe(true);
    const loaded = await loadWorkflow();
    expect(loaded?.proposalSets[0].setId).toBe('P1');
    // It lives in the SAME conversation record as the focus, under the one key.
    expect(appState[KEY]).toBeTruthy();
  });

  it('clearWorkflowState clears only the workflow, leaving the focus intact', async () => {
    const state = await makeState();
    await saveWorkflow(state);
    const { rememberFocus } = await import('../lib/assistant/workingMemory');
    await rememberFocus('conv-1', { projectId: 'p1', topic: 'V02 review' });
    const { clearWorkflowState } = await import('../lib/assistant/workingMemory');
    expect(await clearWorkflowState('conv-1')).toBe(true);
    expect(await loadWorkflow()).toBeNull();
    const { loadFocus } = await import('../lib/assistant/workingMemory');
    const focus = await loadFocus('conv-1');
    expect(focus?.topic).toBe('V02 review');
  });

  it('an empty workflow state is not persisted as an empty shell', async () => {
    const { emptyWorkflowState } = await import('../lib/atlasRuntime/workflowContinuity');
    await saveWorkflow(emptyWorkflowState(1));
    expect(await loadWorkflow()).toBeNull();
  });

  it('fails closed on a stale (TTL-expired) record', async () => {
    const state = await makeState();
    appState[KEY] = JSON.stringify({
      conversationId: 'conv-1',
      updatedAt: Date.now() - 13 * 60 * 60 * 1000, // older than the 12h TTL
      entities: [],
      source: 'tool',
      workflow: state,
    });
    expect(await loadWorkflow()).toBeNull();
  });

  it('ignores a workflow belonging to a different conversation id', async () => {
    const state = await makeState();
    appState[KEY] = JSON.stringify({
      conversationId: 'someone-else',
      updatedAt: Date.now(),
      entities: [],
      source: 'tool',
      workflow: state,
    });
    expect(await loadWorkflow()).toBeNull();
  });
});
