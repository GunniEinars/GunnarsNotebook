/**
 * ATLAS RUNTIME STAGE 6 — PHASE 2: CONVERSATION RETENTION (G9-23).
 *
 * FROZEN CONTRACT (architecture §27, Correction 14):
 *   1. project-scoped retrieval — continuity never crosses projects
 *   2. hard bounded growth — a ceiling per axis
 *   3. deterministic pruning — a stated, tested, oldest-first rule
 *   4. raw conversation prose never becomes project memory
 *   5. no global recent-conversation injection
 *
 * The numeric policy defaults are TUNABLE product policy; the pruning RULE and
 * the isolation guarantees are architectural. These tests assert the BOUNDING
 * BEHAVIOUR, not the literal defaults (one small freeze test pins the constants
 * against accidental drift).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  applyRetention,
  recentMessagesForProject,
  CONVERSATION_RETENTION,
  type RetainedConversation,
} from '../lib/conversationRetention';
import {
  sweepDurableConversations,
  type ConversationRetentionIo,
  type DurableConversationRecord,
} from '../lib/conversationRetentionSweep';
import { useAiConversationStore } from '../store/useAiConversationStore';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000; // fixed reference time

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';

function convo(
  id: string,
  projectId: string | undefined,
  lastActivity: number,
  messages: string[]
): RetainedConversation {
  return {
    id,
    projectId,
    lastActivity,
    messages: messages.map((content, i) => ({ role: 'user', content, timestamp: i })),
  };
}

beforeEach(() => {
  useAiConversationStore.setState({ conversations: {}, activeConversationId: null });
});

describe('conversation retention — bounded + deterministic (G9-23)', () => {
  // A — age pruning, deterministic and boundary-accurate.
  it('A. drops conversations older than the age policy and keeps within-age ones', () => {
    const result = applyRetention(
      [
        convo('old', PROJECT_A, NOW - 100 * DAY, ['gamalt']),
        convo('fresh', PROJECT_A, NOW - 1 * DAY, ['nýtt']),
      ],
      { now: NOW, policy: { maxAgeDays: 90 } }
    );

    expect(result.kept.map((c) => c.id)).toEqual(['fresh']);
    expect(result.droppedConversations).toContain('old');
  });

  it('A2. the age boundary is exact — a conversation exactly at the cutoff is kept', () => {
    const atCutoff = applyRetention(
      [convo('edge', PROJECT_A, NOW - 90 * DAY, ['x'])],
      { now: NOW, policy: { maxAgeDays: 90 } }
    );
    expect(atCutoff.kept.map((c) => c.id)).toEqual(['edge']);

    const justOver = applyRetention(
      [convo('over', PROJECT_A, NOW - 90 * DAY - 1, ['x'])],
      { now: NOW, policy: { maxAgeDays: 90 } }
    );
    expect(justOver.kept).toHaveLength(0);
  });

  // B — per-project conversation cap by oldest lastActivity.
  it('B. enforces the per-project conversation cap, newest lastActivity first', () => {
    const result = applyRetention(
      [
        convo('c1', PROJECT_A, NOW - 3 * DAY, ['a']),
        convo('c2', PROJECT_A, NOW - 2 * DAY, ['b']),
        convo('c3', PROJECT_A, NOW - 1 * DAY, ['c']),
      ],
      { now: NOW, policy: { maxConversationsPerProject: 2 } }
    );

    expect(result.kept.map((c) => c.id).sort()).toEqual(['c2', 'c3']);
    expect(result.droppedConversations).toContain('c1');
  });

  // C — per-project isolation: one project's recency never evicts another's row.
  it('C. a busy project does not evict a quiet project’s only conversation', () => {
    const result = applyRetention(
      [
        // Project A: a single, relatively old but within-age conversation.
        convo('a-only', PROJECT_A, NOW - 40 * DAY, ['A']),
        // Project B: several much more recent conversations.
        convo('b1', PROJECT_B, NOW - 3 * DAY, ['B1']),
        convo('b2', PROJECT_B, NOW - 2 * DAY, ['B2']),
        convo('b3', PROJECT_B, NOW - 1 * DAY, ['B3']),
      ],
      { now: NOW, policy: { maxConversationsPerProject: 1 } }
    );

    const keptIds = result.kept.map((c) => c.id).sort();
    expect(keptIds).toEqual(['a-only', 'b3']);
    expect(result.droppedConversations.sort()).toEqual(['b1', 'b2']);
  });

  // D — message cap, oldest-first, order preserved.
  it('D. enforces the message cap by dropping the OLDEST messages', () => {
    const result = applyRetention(
      [convo('c', PROJECT_A, NOW, ['m1', 'm2', 'm3', 'm4', 'm5'])],
      { now: NOW, policy: { maxMessagesPerConversation: 2, maxCharsPerConversation: 10_000 } }
    );

    expect(result.kept[0].messages.map((m) => m.content)).toEqual(['m4', 'm5']);
    expect(result.droppedMessages.c).toBe(3);
  });

  // E — char cap, deterministic, newest always preserved.
  it('E. enforces the char cap deterministically, oldest-first', () => {
    // Each message is 10 chars; a 25-char cap keeps the newest TWO (20 chars).
    const convo5 = convo('c', PROJECT_A, NOW, [
      'aaaaaaaaaa',
      'bbbbbbbbbb',
      'cccccccccc',
      'dddddddddd',
      'eeeeeeeeee',
    ]);
    const options = {
      now: NOW,
      policy: { maxCharsPerConversation: 25, maxMessagesPerConversation: 100 },
    } as const;

    const first = applyRetention([convo5], options);
    const second = applyRetention([convo5], options);

    const kept = first.kept[0].messages.map((m) => m.content);
    expect(kept).toEqual(['dddddddddd', 'eeeeeeeeee']);
    expect(second.kept[0].messages.map((m) => m.content)).toEqual(kept);
    const total = kept.reduce((n, m) => n + m.length, 0);
    expect(total).toBeLessThanOrEqual(25);
  });

  it('E2. a single over-long message is atomic — the newest is never dropped', () => {
    const huge = 'x'.repeat(500);
    const result = applyRetention([convo('c', PROJECT_A, NOW, [huge])], {
      now: NOW,
      policy: { maxCharsPerConversation: 10, maxMessagesPerConversation: 100 },
    });
    expect(result.kept[0].messages).toHaveLength(1);
    expect(result.kept[0].messages[0].content).toBe(huge);
  });

  // F — the active conversation is protected from whole deletion.
  it('F. protects the active conversation from whole-conversation deletion', () => {
    const result = applyRetention(
      [
        convo('active', PROJECT_A, NOW - 400 * DAY, ['still here']),
        convo('other', PROJECT_A, NOW - 1 * DAY, ['newer']),
      ],
      { now: NOW, protectConversationId: 'active', policy: { maxAgeDays: 90 } }
    );
    expect(result.kept.map((c) => c.id)).toContain('active');
    expect(result.droppedConversations).not.toContain('active');
  });

  it('F2. the protected conversation still obeys its per-message hard bound', () => {
    const result = applyRetention(
      [convo('active', PROJECT_A, NOW, ['m1', 'm2', 'm3', 'm4'])],
      {
        now: NOW,
        protectConversationId: 'active',
        policy: { maxMessagesPerConversation: 2 },
      }
    );
    expect(result.kept[0].messages.map((m) => m.content)).toEqual(['m3', 'm4']);
  });

  // G — project-aware retrieval never crosses projects.
  it('G. project-aware retrieval returns only the requested project’s messages', () => {
    const conversations = [
      convo('a', PROJECT_A, NOW - 1 * DAY, ['A1', 'A2']),
      convo('b', PROJECT_B, NOW, ['B1']),
    ];

    const forA = recentMessagesForProject(conversations, PROJECT_A, { limit: 10 }).map(
      (m) => m.content
    );
    expect(forA).toEqual(['A1', 'A2']);
    expect(forA).not.toContain('B1');
  });

  // H — no-project aggregation returns nothing.
  it('H. no-project retrieval returns no project histories', () => {
    const conversations = [convo('a', PROJECT_A, NOW, ['A1'])];
    expect(recentMessagesForProject(conversations, undefined)).toEqual([]);
    expect(recentMessagesForProject(conversations, null)).toEqual([]);
    expect(recentMessagesForProject(conversations, '')).toEqual([]);
  });

  // I — determinism: identical input yields identical output; input untouched.
  it('I. identical input yields identical retained state', () => {
    const input = [
      convo('c1', PROJECT_A, NOW - 1 * DAY, ['a', 'b', 'c']),
      convo('c2', PROJECT_B, NOW, ['d']),
    ];
    const snapshot = JSON.stringify(input);

    const r1 = applyRetention(input, { now: NOW });
    const r2 = applyRetention(input, { now: NOW });

    expect(JSON.stringify(r1)).toBe(JSON.stringify(r2));
    // Purely functional — the input is never mutated.
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  // J — retention never creates summaries, assertions or memory records.
  it('J. produces only pruned conversations — no summaries/assertions/memory', () => {
    const result = applyRetention(
      [convo('c', PROJECT_A, NOW, ['m1', 'm2', 'm3'])],
      { now: NOW, policy: { maxMessagesPerConversation: 1 } }
    );

    expect(Object.keys(result).sort()).toEqual([
      'droppedConversations',
      'droppedMessages',
      'kept',
    ]);
    const serialized = JSON.stringify(result).toLowerCase();
    for (const forbidden of ['summary', 'assertion', 'memory']) {
      expect(serialized).not.toContain(forbidden);
    }
    // Every kept row is still a conversation with messages, not a derived record.
    for (const c of result.kept) {
      expect(c).toHaveProperty('id');
      expect(c).toHaveProperty('messages');
      expect(Array.isArray(c.messages)).toBe(true);
    }
  });
});

describe('retention policy and store ownership', () => {
  it('the tunable policy constants are stable (freeze against accidental drift)', () => {
    expect(CONVERSATION_RETENTION).toEqual({
      maxAgeDays: 90,
      maxConversationsPerProject: 20,
      maxMessagesPerConversation: 200,
      maxCharsPerConversation: 200_000,
    });
  });

  it('the store bounds growth at its write boundary and protects the active transcript', () => {
    const base = Date.now();
    const conversations: Record<string, any> = {};
    for (let i = 0; i < 25; i++) {
      conversations[`c${i}`] = {
        id: `c${i}`,
        title: `C${i}`,
        projectId: PROJECT_A,
        // All within the age policy, so the PER-PROJECT CAP is the operative bound.
        lastActivity: base - (25 - i) * 60_000,
        source: 'chat' as const,
        messages: [{ role: 'user', content: `msg-${i}`, timestamp: i }],
      };
    }
    useAiConversationStore.setState({ conversations });

    // Writing to c0 makes it the newest and triggers retention.
    useAiConversationStore.getState().addMessage('c0', {
      role: 'user',
      content: 'nyjasta',
      timestamp: 999,
    });

    const after = useAiConversationStore.getState().conversations;
    const count = Object.keys(after).length;
    expect(count).toBe(CONVERSATION_RETENTION.maxConversationsPerProject);
    // The active conversation survived and kept its new message.
    expect(after.c0).toBeDefined();
    expect(after.c0.messages[after.c0.messages.length - 1].content).toBe('nyjasta');
  });
});

// ============================================================================
// B1 — DURABLE (SQLite) RETENTION
//
// The mirror tests above bound a cache; these bound the DURABLE store. The
// orchestrator rides the EXISTING conversation commands and the SAME pure
// algorithm, so these tests drive it against an in-memory durable store that
// models `ai_conversations` (rows that survive a process restart).
// ============================================================================

const HOUR = 60 * 60 * 1000;

function durableConvo(
  id: string,
  projectId: string | undefined,
  updatedAt: number,
  messages: string[]
): DurableConversationRecord {
  return {
    id,
    projectId: projectId ?? null,
    title: id,
    updatedAt,
    messages: messages.map((content, i) => ({ role: 'user', content, timestamp: i })),
  };
}

/**
 * An in-memory durable store. The `rows` Map is the "SQLite file": a fresh IO
 * built over the SAME Map models a restart/reload from disk (pruned rows are
 * physically gone, so they cannot reappear).
 */
function makeDurableStore(seed: DurableConversationRecord[]) {
  const rows = new Map<string, DurableConversationRecord>(
    seed.map((r) => [r.id, { ...r, messages: [...r.messages] }])
  );
  const io: ConversationRetentionIo = {
    async list() {
      return [...rows.values()].map((r) => ({
        id: r.id,
        projectId: r.projectId ?? null,
        updatedAt: r.updatedAt,
      }));
    },
    async load(id) {
      const r = rows.get(id);
      return r ? { ...r, messages: [...r.messages] } : null;
    },
    async remove(id) {
      rows.delete(id);
    },
    async save(rec) {
      rows.set(rec.id, { ...rec, messages: [...rec.messages] });
    },
  };
  return { io, rows };
}

describe('durable conversation retention (B1)', () => {
  it('1. bounds the durable row count per project to the conversation cap', async () => {
    const seed: DurableConversationRecord[] = [];
    for (let i = 0; i < 25; i++) {
      seed.push(durableConvo(`a${i}`, PROJECT_A, NOW - (25 - i) * HOUR, [`m${i}`]));
    }
    const { io, rows } = makeDurableStore(seed);

    const result = await sweepDurableConversations(io, {
      now: NOW,
      policy: { maxConversationsPerProject: 20 },
    });

    expect(rows.size).toBe(20);
    expect(result.deleted).toHaveLength(5);
    // The OLDEST are the ones physically removed.
    expect([...rows.keys()]).not.toContain('a0');
    expect([...rows.keys()]).not.toContain('a4');
    expect([...rows.keys()]).toContain('a5');
    expect([...rows.keys()]).toContain('a24');
  });

  it('2. physically removes age-expired rows', async () => {
    const { io, rows } = makeDurableStore([
      durableConvo('old', PROJECT_A, NOW - 100 * DAY, ['gamalt']),
      durableConvo('fresh', PROJECT_A, NOW - 1 * DAY, ['nýtt']),
    ]);

    const result = await sweepDurableConversations(io, {
      now: NOW,
      policy: { maxAgeDays: 90 },
    });

    expect(rows.has('old')).toBe(false);
    expect(rows.has('fresh')).toBe(true);
    expect(result.deleted).toContain('old');
  });

  it('3. does NOT trim a durable row — message bounds are not storage policy (P3)', async () => {
    const { io, rows } = makeDurableStore([
      durableConvo('c', PROJECT_A, NOW, ['m1', 'm2', 'm3', 'm4', 'm5']),
    ]);

    const result = await sweepDurableConversations(io, {
      now: NOW,
      policy: { maxMessagesPerConversation: 2 },
    });

    const stored = rows.get('c');
    expect(stored?.messages.map((m) => m.content)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
    expect(result).toEqual({ deleted: [] });
  });

  it('3b. does NOT char-trim a durable row (P3)', async () => {
    const { io, rows } = makeDurableStore([
      durableConvo('c', PROJECT_A, NOW, [
        'aaaaaaaaaa',
        'bbbbbbbbbb',
        'cccccccccc',
        'dddddddddd',
        'eeeeeeeeee',
      ]),
    ]);

    await sweepDurableConversations(io, {
      now: NOW,
      policy: { maxCharsPerConversation: 25, maxMessagesPerConversation: 100 },
    });

    const kept = rows.get('c')?.messages.map((m) => m.content) ?? [];
    expect(kept).toEqual([
      'aaaaaaaaaa',
      'bbbbbbbbbb',
      'cccccccccc',
      'dddddddddd',
      'eeeeeeeeee',
    ]);
  });

  it('4. a reload from the durable store does NOT resurrect pruned rows, and keeps every message', async () => {
    const { io, rows } = makeDurableStore([
      durableConvo('old', PROJECT_A, NOW - 100 * DAY, ['gamalt']),
      ...Array.from({ length: 24 }, (_, i) =>
        durableConvo(`a${i}`, PROJECT_A, NOW - (24 - i) * HOUR, ['m1', 'm2', 'm3', 'm4'])
      ),
    ]);

    await sweepDurableConversations(io, {
      now: NOW,
      policy: { maxAgeDays: 90, maxConversationsPerProject: 20, maxMessagesPerConversation: 2 },
    });

    // Simulate a restart: a brand-new IO over the SAME durable backing store.
    const reloaded = makeDurableStore([...rows.values()].map((r) => ({ ...r })));
    const visible = await reloaded.io.list();
    expect(visible).toHaveLength(20);
    expect(visible.map((r) => r.id)).not.toContain('old');
    for (const meta of visible) {
      const rec = await reloaded.io.load(meta.id);
      // P3 — whole-conversation pruning survives; message trimming does not happen.
      expect(rec?.messages.map((m) => m.content)).toEqual(['m1', 'm2', 'm3', 'm4']);
    }
  });

  it('5. protects the active conversation from whole-conversation deletion', async () => {
    const seed: DurableConversationRecord[] = [
      // The active conversation is the OLDEST, i.e. the first the cap would drop.
      durableConvo('active', PROJECT_A, NOW - 30 * DAY, ['still here']),
      ...Array.from({ length: 24 }, (_, i) =>
        durableConvo(`a${i}`, PROJECT_A, NOW - (24 - i) * HOUR, ['x'])
      ),
    ];
    const { io, rows } = makeDurableStore(seed);

    await sweepDurableConversations(io, {
      now: NOW,
      protectConversationId: 'active',
      policy: { maxConversationsPerProject: 20 },
    });

    // The active conversation survives even though recency alone would evict it.
    // It is a single bounded exception ON TOP of the per-project cap (exactly as
    // the pure algorithm protects it), so the store holds cap + 1: still bounded,
    // and the next sweep prunes it once it is no longer the active conversation.
    expect(rows.has('active')).toBe(true);
    expect(rows.size).toBe(21);
  });

  it('6. the protected active conversation keeps every message (P3)', async () => {
    const { io, rows } = makeDurableStore([
      durableConvo('active', PROJECT_A, NOW, ['m1', 'm2', 'm3', 'm4']),
    ]);

    await sweepDurableConversations(io, {
      now: NOW,
      protectConversationId: 'active',
      policy: { maxMessagesPerConversation: 2 },
    });

    expect(rows.get('active')?.messages.map((m) => m.content)).toEqual([
      'm1',
      'm2',
      'm3',
      'm4',
    ]);
  });

  it('7. Project A volume does not delete a valid Project B conversation', async () => {
    const seed: DurableConversationRecord[] = [];
    for (let i = 0; i < 25; i++) {
      seed.push(durableConvo(`a${i}`, PROJECT_A, NOW - (25 - i) * HOUR, [`A${i}`]));
    }
    // Project B: a single, quiet, within-age conversation.
    seed.push(durableConvo('b-only', PROJECT_B, NOW - 40 * DAY, ['B']));
    const { io, rows } = makeDurableStore(seed);

    await sweepDurableConversations(io, {
      now: NOW,
      policy: { maxConversationsPerProject: 20 },
    });

    expect(rows.has('b-only')).toBe(true);
    expect(rows.get('b-only')?.messages.map((m) => m.content)).toEqual(['B']);
    // Only Project A's excess was pruned.
    const remainingA = [...rows.values()].filter((r) => r.projectId === PROJECT_A);
    expect(remainingA).toHaveLength(20);
  });

  it('8. retention produces only pruned conversations — no summaries/assertions/memory', async () => {
    const { io, rows } = makeDurableStore([
      durableConvo('c', PROJECT_A, NOW, ['m1', 'm2', 'm3']),
    ]);

    const result = await sweepDurableConversations(io, {
      now: NOW,
      policy: { maxMessagesPerConversation: 1 },
    });

    expect(Object.keys(result).sort()).toEqual(['deleted']);
    const serialized = JSON.stringify([...rows.values(), result]).toLowerCase();
    for (const forbidden of ['summary', 'assertion', 'memory']) {
      expect(serialized).not.toContain(forbidden);
    }
    // P3 — the row keeps every message; the sweep never rewrites a survivor.
    expect(rows.get('c')?.messages.map((m) => m.content)).toEqual(['m1', 'm2', 'm3']);
    for (const r of rows.values()) {
      expect(r).toHaveProperty('id');
      expect(Array.isArray(r.messages)).toBe(true);
    }
  });

  it('never loads or rewrites a surviving row (no repeated full-history copies)', async () => {
    const { io } = makeDurableStore([
      durableConvo('c', PROJECT_A, NOW - 1 * HOUR, ['m1', 'm2']),
      durableConvo('d', PROJECT_A, NOW - 2 * HOUR, Array.from({ length: 250 }, (_, i) => `m${i}`)),
    ]);
    let loads = 0;
    let saves = 0;
    const countingIo: ConversationRetentionIo = {
      ...io,
      load: async (id) => {
        loads++;
        return io.load(id);
      },
      save: async (rec) => {
        saves++;
        await io.save(rec);
      },
    };

    const result = await sweepDurableConversations(countingIo, { now: NOW });
    expect(result.deleted).toEqual([]);
    expect(loads).toBe(0);
    expect(saves).toBe(0);
  });
});
