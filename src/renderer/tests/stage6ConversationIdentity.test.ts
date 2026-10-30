/**
 * ATLAS RUNTIME STAGE 6 — PHASE 3 (B2): STABLE CONVERSATION MESSAGE IDENTITY.
 *
 * The Phase-3 defect identified a promotion source by `(conversationId, array
 * index)` against a MUTABLE history array. Phase 2 legitimately trims that array
 * (message cap, char cap, compression, durable retention sweep), so an index is
 * not an identity. These tests pin the replacement: a stable `messageId` that
 * survives save/reload, head trimming and compression, and that a removed
 * message resolves to NOTHING — never to the message that slid into its
 * position.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';

const h = vi.hoisted(() => {
  const conversations = new Map<string, any>();
  const invoke = vi.fn(async (command: string, args: any): Promise<unknown> => {
    if (command === 'ai:getConversation') return conversations.get(args) ?? null;
    return null;
  });
  return { conversations, invoke };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (command: string, args: any) => h.invoke(command, args),
    listen: async () => () => {},
  },
}));

import { resolvePromotionSource } from '../lib/assertions/repository';
import {
  adoptStampedMessageIds,
  findMessageByStableId,
  newConversationMessageId,
  stampMessageIds,
  verifySourceAnchor,
} from '../lib/conversationMessage';

function messages(...entries: Array<{ messageId?: string; role: string; content: string }>) {
  return entries;
}

beforeEach(() => {
  h.invoke.mockClear();
  h.conversations.clear();
  h.conversations.set('conv-1', {
    projectId: PROJECT_A,
    messages: messages(
      { messageId: 'u0', role: 'user', content: 'U0 first' },
      { messageId: 'u1', role: 'user', content: 'U1 second' },
      { messageId: 'u2', role: 'user', content: 'U2 the one to remember' },
      { messageId: 'u3', role: 'user', content: 'U3 last' },
      { messageId: 'a1', role: 'assistant', content: 'A1 model reply' },
    ),
  });
});

describe('Stage 6 B2 — stable message identity is not a position', () => {
  it('A. survives head trimming of earlier messages', async () => {
    const before = await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1', messageId: 'u2' });
    expect(before?.content).toBe('U2 the one to remember');

    // Phase-2 retention drops the two oldest messages. `u2` is now at index 0.
    h.conversations.set('conv-1', {
      projectId: PROJECT_A,
      messages: messages(
        { messageId: 'u2', role: 'user', content: 'U2 the one to remember' },
        { messageId: 'u3', role: 'user', content: 'U3 last' },
        { messageId: 'a1', role: 'assistant', content: 'A1 model reply' },
      ),
    });
    const after = await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1', messageId: 'u2' });
    expect(after?.content).toBe('U2 the one to remember');
  });

  it('B. a removed source resolves to nothing — never the message that took its place', async () => {
    h.conversations.set('conv-1', {
      projectId: PROJECT_A,
      messages: messages(
        { messageId: 'u0', role: 'user', content: 'U0 first' },
        { messageId: 'u1', role: 'user', content: 'U1 second' },
        { messageId: 'u3', role: 'user', content: 'U3 last' },
      ),
    });
    // `u2` was removed; the resolver must NOT return u3 (which now sits where
    // u2 used to be under the old index scheme).
    expect(await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1', messageId: 'u2' })).toBeNull();
  });

  it('C. survives history compression that removed earlier turns', async () => {
    // Compression replaces everything before the retained window.
    h.conversations.set('conv-1', {
      projectId: PROJECT_A,
      messages: messages({ messageId: 'u2', role: 'user', content: 'U2 the one to remember' }),
    });
    const source = await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1', messageId: 'u2' });
    expect(source?.content).toBe('U2 the one to remember');
    expect(source?.provenance.revision).toBe('u2');
  });

  it('D. survives save/reload serialization with the same id and content', async () => {
    const stored = h.conversations.get('conv-1');
    // A JSON round-trip is exactly what `conversation_save` / `conversation_load`
    // do (messages as a JSON string column).
    const reloaded = JSON.parse(JSON.stringify(stored));
    h.conversations.set('conv-1', reloaded);
    const source = await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1', messageId: 'u2' });
    expect(source?.content).toBe('U2 the one to remember');
  });

  it('E. refuses when a model-supplied anchor does not match the resolved message', async () => {
    expect(
      await resolvePromotionSource({
        sourceType: 'conversation',
        sourceId: 'conv-1',
        messageId: 'u2',
        anchor: 'U3 last',
      }),
    ).toBeNull();
    // The anchor is normalised before comparison, and a genuine excerpt passes.
    const ok = await resolvePromotionSource({
      sourceType: 'conversation',
      sourceId: 'conv-1',
      messageId: 'u2',
      anchor: 'THE ONE to remember',
    });
    expect(ok?.content).toBe('U2 the one to remember');
  });

  it('F. refuses an assistant message id', async () => {
    expect(await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1', messageId: 'a1' })).toBeNull();
  });

  it('G. duplicate identical text at different positions is distinguished by stable id', async () => {
    h.conversations.set('conv-dup', {
      projectId: PROJECT_A,
      messages: messages(
        { messageId: 'first', role: 'user', content: 'Same words' },
        { messageId: 'second', role: 'user', content: 'Same words' },
      ),
    });
    const first = await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-dup', messageId: 'first' });
    const second = await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-dup', messageId: 'second' });
    expect(first?.provenance.revision).toBe('first');
    expect(second?.provenance.revision).toBe('second');
  });

  it('H. has no index fallback: a numeric revision/position is not a message id', async () => {
    // A legacy caller passing a zero-based index as the revision must not resolve.
    const legacy = await resolvePromotionSource({
      sourceType: 'conversation',
      sourceId: 'conv-1',
      // @ts-expect-error — removed field: an index is not a durable identity.
      sourceRevision: '2',
    });
    expect(legacy).toBeNull();
    // And a missing message id is a refusal even though the array is non-empty.
    expect(await resolvePromotionSource({ sourceType: 'conversation', sourceId: 'conv-1' })).toBeNull();
  });
});

describe('Stage 6 B2 — the identity helpers', () => {
  it('stampMessageIds assigns an id once and never overwrites an existing one', () => {
    const list = [
      { messageId: 'kept', role: 'user', content: 'a' },
      { role: 'user', content: 'b' },
      { role: 'assistant', content: 'c' },
    ];
    expect(stampMessageIds(list)).toBe(2);
    expect(list[0].messageId).toBe('kept');
    expect(typeof list[1].messageId).toBe('string');
    expect(list[1].messageId).not.toBe(list[2].messageId);
    // A second stamp is a no-op.
    expect(stampMessageIds(list)).toBe(0);
  });

  it('newConversationMessageId is unique and prefixed', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newConversationMessageId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id.startsWith('msg_')).toBe(true);
  });

  it('findMessageByStableId refuses a duplicate identity rather than picking one', () => {
    const list = [
      { messageId: 'dup', role: 'user', content: 'one' },
      { messageId: 'dup', role: 'user', content: 'two' },
    ];
    expect(findMessageByStableId(list, 'dup')).toBeNull();
    expect(findMessageByStableId(list, 'missing')).toBeNull();
  });

  it('verifySourceAnchor is optional and a mismatch is false', () => {
    expect(verifySourceAnchor('', 'anything')).toBe(true);
    expect(verifySourceAnchor(null, 'anything')).toBe(true);
    expect(verifySourceAnchor('  THE ONE  ', 'U2 the one to remember')).toBe(true);
    expect(verifySourceAnchor('not present', 'U2 the one to remember')).toBe(false);
  });
});

describe('Stage 6 B2 — stamped ids are reflected by POSITION, never by text', () => {
  it('adopts a persisted id onto the same-position id-less live message', () => {
    const live = [
      { role: 'user', content: 'Q' },
      { role: 'assistant', content: 'A' },
    ];
    const persisted = [
      { role: 'user', content: 'Q', messageId: 'u1' },
      { role: 'assistant', content: 'A', messageId: 'a1' },
    ];
    const result = adoptStampedMessageIds(live, persisted);
    expect(result?.adopted).toBe(2);
    expect(result?.messages.map((message) => message.messageId)).toEqual(['u1', 'a1']);
    // The live objects keep their own fields/content.
    expect(result?.messages[1].content).toBe('A');
  });

  it('stops at the first divergence instead of searching for equal text elsewhere', () => {
    const live = [
      { role: 'user', content: 'SAME TEXT' },
      { role: 'assistant', content: 'LIVE ANSWER' },
      { role: 'user', content: 'OTHER' },
      { role: 'assistant', content: 'SAME TEXT' },
    ];
    const persisted = [
      { role: 'user', content: 'SAME TEXT', messageId: 'u-first' },
      { role: 'assistant', content: 'DURABLE ANSWER', messageId: 'a-first' },
      { role: 'user', content: 'OTHER', messageId: 'u-other' },
      { role: 'assistant', content: 'SAME TEXT', messageId: 'a-last' },
    ];
    const result = adoptStampedMessageIds(live, persisted);
    expect(result?.adopted).toBe(1);
    expect(result?.messages[0].messageId).toBe('u-first');
    expect(result?.messages[1].messageId).toBeUndefined();
    expect(result?.messages[3].messageId).toBeUndefined();
  });

  it('never overwrites an existing identity, and a conflicting id stops the walk', () => {
    const live = [
      { role: 'user', content: 'Q', messageId: 'local-id' },
      { role: 'assistant', content: 'A' },
    ];
    const persisted = [
      { role: 'user', content: 'Q', messageId: 'different-id' },
      { role: 'assistant', content: 'A', messageId: 'a1' },
    ];
    expect(adoptStampedMessageIds(live, persisted)).toBeNull();

    const aligned = adoptStampedMessageIds(
      [{ role: 'user', content: 'Q', messageId: 'same-id' }, { role: 'assistant', content: 'A' }],
      [
        { role: 'user', content: 'Q', messageId: 'same-id' },
        { role: 'assistant', content: 'A', messageId: 'a1' },
      ]
    );
    expect(aligned?.adopted).toBe(1);
    expect(aligned?.messages[0].messageId).toBe('same-id');
    expect(aligned?.messages[1].messageId).toBe('a1');
  });

  it('does not reorder or drop anything when the persisted list is longer', () => {
    const live = [{ role: 'user', content: 'Q' }];
    const persisted = [
      { role: 'user', content: 'Q', messageId: 'u1' },
      { role: 'assistant', content: 'NOT YET IN THE LIVE BUCKET', messageId: 'a1' },
    ];
    const result = adoptStampedMessageIds(live, persisted);
    expect(result?.messages).toHaveLength(1);
    expect(result?.messages[0].messageId).toBe('u1');
  });
});
