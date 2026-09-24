/**
 * Stage 1F — trust-level enforcement moved to the central boundary.
 *
 * Audited: `aiTrustLevel === 'sandbox'` was checked at exactly 2 of the ~43
 * call sites that reach `toolExecutor.execute()` — agentController's primary
 * chat loop, and the autonomous loop's `executionLayer`. Every other path
 * (the PHASE 3 follow-up loop, hallucination recovery, `rendererToolBridge`
 * — Telegram and ZeroClaw — `PlaybookEngine`, `EnhancedChatPanel`, CatchUp,
 * ResultPanel, DashboardInsights, `scaffoldService`) had no check at all, and
 * the two that DID check had already drifted apart (executionLayer's list
 * was missing rename_/link_/unlink_/folder_*, so `folder_delete` from the
 * autonomous loop was never actually blocked).
 *
 * These tests call `toolExecutor.execute()` DIRECTLY with no wrapper — the
 * same shape every one of the previously-unguarded call sites uses — proving
 * the boundary itself blocks a write in sandbox mode, not a caller's own
 * courtesy check.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

const invoke = vi.fn(async (channel: string, _args: any) => {
  if (channel === 'project:list') return [{ id: 'aaaaaaaa-1111-4111-8111-111111111111', name: 'Project', updatedAt: 1 }];
  if (channel.endsWith(':list')) return [];
  return { id: 'created-1' };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const originalTrustLevel = useAiSettingsStore.getState().aiTrustLevel;

beforeEach(() => {
  invoke.mockClear();
});

afterEach(() => {
  useAiSettingsStore.setState({ aiTrustLevel: originalTrustLevel } as any);
});

describe('sandbox mode blocks at the executor boundary — no wrapper required', () => {
  it('blocks create_task called directly, as a Telegram/PlaybookEngine/ResultPanel path would', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: 'aaaaaaaa-1111-4111-8111-111111111111' } },
      { sessionId: 's' }
    );
    expect(res.content).toMatch(/sandbox mode/i);
    expect(res.metadata?.notApplied).toBe(true);
    // No create_task IPC call ever reached the backend.
    expect(invoke).not.toHaveBeenCalledWith('task:create', expect.anything());
  });

  it('blocks delete_task the same way', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'delete_task', args: { id: 't1' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('blocks folder_delete — the exact tool executionLayer\'s OLD narrower list let through', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'folder_delete', args: { path: '/tmp/x' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/sandbox mode/i);
  });

  it('blocks send_telegram_message', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'send_telegram_message', args: { message: 'hi' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('does NOT block a read tool — sandbox only blocks writes', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'sandbox' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute({ id: 'x', name: 'list_tasks', args: {} }, { sessionId: 's' });
    expect(res.metadata?.notApplied).not.toBe(true);
  });

  it('supervised mode does not block writes', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'supervised' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: 'aaaaaaaa-1111-4111-8111-111111111111' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).not.toBe(true);
    expect(res.content).not.toMatch(/sandbox mode/i);
  });

  it('autonomous mode does not block writes either', async () => {
    useAiSettingsStore.setState({ aiTrustLevel: 'autonomous' } as any);
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await toolExecutor.execute(
      { id: 'x', name: 'create_task', args: { title: 'X', projectId: 'aaaaaaaa-1111-4111-8111-111111111111' } },
      { sessionId: 's' }
    );
    expect(res.metadata?.notApplied).not.toBe(true);
  });
});

describe('isWriteOperationName — the shared predicate both callers now use', () => {
  it('matches every write prefix the two drifted copies covered between them', async () => {
    const { isWriteOperationName } = await import('../lib/toolExecutor');
    for (const name of [
      'create_task', 'update_risk', 'delete_note', 'rename_notebook',
      'link_entities', 'unlink_knowledge_base_from_project', 'send_telegram_message',
      'folder_write_file', 'folder_create_directory', 'folder_delete',
      // v3.67.0 additions. `resolve_open_loop` mutates persistent assistant
      // memory while carrying no write prefix — the exact shape this predicate
      // exists to catch, and the one the review found the sandbox gate missing.
      'add_bidder', 'log_email', 'reschedule_project', 'sync_calendar',
      'resolve_open_loop', 'add_project_alias',
    ]) {
      expect(isWriteOperationName(name), name).toBe(true);
    }
  });

  it('does not match read tools', async () => {
    const { isWriteOperationName } = await import('../lib/toolExecutor');
    for (const name of [
      'list_tasks', 'get_project', 'search_knowledge_base', 'global_search',
      'search_communications', 'list_open_loops',
    ]) {
      expect(isWriteOperationName(name), name).toBe(false);
    }
  });
});

