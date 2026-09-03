/**
 * The live-append + unread-badge pipe `ChatInterface`/`Header`/`Layout`
 * subscribe to for a message Atlas posts unprompted. Durability is a
 * separate concern (agentController.recordAssistantNotice) — this store is
 * purely the in-session mechanism, so these tests only cover its own
 * bookkeeping: appends land in order, an id is assigned when none is given,
 * and every append increments unread until the panel reads them.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { useAtlasProactiveStore } from '../store/useAtlasProactiveStore';

beforeEach(() => {
  useAtlasProactiveStore.setState({ messages: [], unreadCount: 0 });
});

describe('useAtlasProactiveStore', () => {
  it('appends in order and assigns an id when none is given', () => {
    useAtlasProactiveStore.getState().appendLive({ content: 'first', timestamp: 1 });
    useAtlasProactiveStore.getState().appendLive({ content: 'second', timestamp: 2 });

    const { messages } = useAtlasProactiveStore.getState();
    expect(messages.map((m) => m.content)).toEqual(['first', 'second']);
    expect(messages[0].id).toBeTruthy();
    expect(messages[0].id).not.toBe(messages[1].id);
  });

  it('keeps a caller-supplied id rather than generating a new one', () => {
    useAtlasProactiveStore.getState().appendLive({ id: 'fixed', content: 'x', timestamp: 1 });
    expect(useAtlasProactiveStore.getState().messages[0].id).toBe('fixed');
  });

  it('increments unread on every append and clears to zero on markRead', () => {
    useAtlasProactiveStore.getState().appendLive({ content: 'a', timestamp: 1 });
    useAtlasProactiveStore.getState().appendLive({ content: 'b', timestamp: 2 });
    expect(useAtlasProactiveStore.getState().unreadCount).toBe(2);

    useAtlasProactiveStore.getState().markRead();
    expect(useAtlasProactiveStore.getState().unreadCount).toBe(0);
    // markRead never clears history, only the badge
    expect(useAtlasProactiveStore.getState().messages).toHaveLength(2);
  });

  it('carries metadata through untouched, for the approval-card / project-tag renderers', () => {
    useAtlasProactiveStore.getState().appendLive({
      content: 'Atlas wants to create_risk: ...',
      timestamp: 1,
      metadata: { approvalId: 'approval_1', projectName: 'Menningarhúsið' },
    });
    expect(useAtlasProactiveStore.getState().messages[0].metadata).toEqual({
      approvalId: 'approval_1',
      projectName: 'Menningarhúsið',
    });
  });
});
