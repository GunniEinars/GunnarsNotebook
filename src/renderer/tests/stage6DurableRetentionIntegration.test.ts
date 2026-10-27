/**
 * ATLAS RUNTIME STAGE 6 — PHASE 2 (B1): the durable-retention sweep is wired to
 * the OWNER boundary, not merely implemented.
 *
 * `stage6Retention.test.ts` proves the orchestrator's semantics against an
 * in-memory durable store. This test proves the WIRING: `agentController`'s
 * durable write path (`saveContext`) actually runs the sweep, so the SQLite
 * mirror can never outgrow the bounded local mirror — and a restart reading the
 * same durable store cannot resurrect pruned rows or messages.
 *
 * The mocked `tauriAdapter` models `ai_conversations` as a Map: the four
 * conversation commands (`conversation_save` / `_load` / `_list` / `_delete`)
 * operate on it exactly as the Rust commands do. A fresh Map view over the SAME
 * backing store models a process restart.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';
const HOUR = 60 * 60 * 1000;

interface Row {
  id: string;
  projectId: string | null;
  title: string;
  messages: Array<{ role?: string; content: string; timestamp?: number }>;
  createdAt: number;
  updatedAt: number;
}

const store = vi.hoisted(() => {
  const rows = new Map<string, Row>();
  const invoke = vi.fn(async (channel: string, args: any) => {
    switch (channel) {
      case 'ai:saveConversation': {
        const d = args ?? {};
        const prev = rows.get(d.id);
        const row: Row = {
          id: d.id,
          projectId: typeof d.projectId === 'string' ? d.projectId : null,
          title: d.title ?? prev?.title ?? 'Untitled',
          messages: Array.isArray(d.messages) ? d.messages : [],
          createdAt: prev?.createdAt ?? Date.now(),
          updatedAt: Date.now(),
        };
        rows.set(d.id, row);
        return { success: true, id: d.id };
      }
      case 'ai:getConversation': {
        const id = typeof args === 'string' ? args : args?.id;
        return rows.get(id) ?? null;
      }
      case 'ai:listConversations': {
        return [...rows.values()].map(({ id, projectId, title, createdAt, updatedAt }) => ({
          id,
          projectId,
          title,
          createdAt,
          updatedAt,
        }));
      }
      case 'ai:clearConversation': {
        const id = typeof args === 'string' ? args : args?.id;
        rows.delete(id);
        return true;
      }
      default:
        return null;
    }
  });
  return { rows, invoke };
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (channel: string, args: any) => store.invoke(channel, args),
    listen: async () => () => {},
  },
}));

import { agentController } from '../lib/agentController';

const HISTORY_CAP = 200; // CONVERSATION_RETENTION.maxMessagesPerConversation
const CONVO_CAP = 20; // CONVERSATION_RETENTION.maxConversationsPerProject

function seed(id: string, projectId: string, updatedAt: number, messageCount: number) {
  store.rows.set(id, {
    id,
    projectId,
    title: id,
    messages: Array.from({ length: messageCount }, (_, i) => ({
      role: 'user',
      content: `${id}-m${i}`,
      timestamp: i,
    })),
    createdAt: updatedAt,
    updatedAt,
  });
}

/** Drive the real durable write path (the owner boundary). */
async function saveConversation(id: string, projectId: string, messageCount: number) {
  await (agentController as any).saveContext({
    conversationId: id,
    projectId,
    history: Array.from({ length: messageCount }, (_, i) => ({
      role: 'user' as const,
      content: `${id}-m${i}`,
    })),
  });
}

beforeEach(() => {
  store.rows.clear();
  store.invoke.mockClear();
});

describe('durable retention is wired to the owner boundary (B1)', () => {
  it('saveContext prunes over-cap durable conversations per project', async () => {
    const now = Date.now();
    // 25 conversations in Project A (cap is 20), and one quiet Project B row.
    for (let i = 0; i < 25; i++) {
      seed(`a${i}`, PROJECT_A, now - (25 - i) * HOUR, 2);
    }
    seed('b-only', PROJECT_B, now - 40 * 24 * HOUR, 2);

    // A normal save for one of them runs the sweep.
    await saveConversation('a24', PROJECT_A, 2);

    const aRows = [...store.rows.values()].filter((r) => r.projectId === PROJECT_A);
    expect(aRows.length).toBeLessThanOrEqual(CONVO_CAP + 1); // +1 = protected active
    expect(store.rows.has('b-only')).toBe(true);
    // The oldest were physically removed.
    expect(store.rows.has('a0')).toBe(false);
  });

  it('saveContext persists a trimmed conversation and a reload cannot resurrect it', async () => {
    const now = Date.now();
    // An over-limit conversation already on disk, well beyond the message cap.
    seed('huge', PROJECT_A, now - HOUR, HISTORY_CAP + 20);

    await saveConversation('other', PROJECT_A, 1);

    const huge = store.rows.get('huge');
    expect(huge?.messages.length).toBeLessThanOrEqual(HISTORY_CAP);

    // "Restart": a fresh read over the SAME durable backing store.
    const visible = [...store.rows.values()].map((r) => ({ id: r.id }));
    const reloadedHuge = store.rows.get('huge');
    expect(visible.map((r) => r.id)).toContain('huge');
    expect(reloadedHuge?.messages.length).toBeLessThanOrEqual(HISTORY_CAP);
  });

  it('saveContext bounds the ACTIVE conversation before writing it', async () => {
    await saveConversation('active', PROJECT_A, HISTORY_CAP + 15);

    // B2 project identity — the durable transcript is stored per project, so the
    // owner boundary writes `active::<projectId>` (the retention cap is unchanged).
    const row = store.rows.get(`active::${PROJECT_A}`);
    expect(row?.messages.length).toBeLessThanOrEqual(HISTORY_CAP);
  });

  it('does not create summaries/assertions/memory rows', async () => {
    await saveConversation('c', PROJECT_A, 3);
    const serialized = JSON.stringify([...store.rows.values()]).toLowerCase();
    for (const forbidden of ['summary', 'assertion', 'memory']) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});
