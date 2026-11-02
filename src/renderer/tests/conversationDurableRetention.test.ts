/**
 * P3 — DURABLE CONVERSATION HISTORY IS NOT A MODEL-CONTEXT BUDGET.
 *
 * The reported defect: an ordinary turn silently deleted the oldest messages
 * from the user's durable transcript once a conversation crossed 200 messages or
 * 200,000 characters. Those numbers are a MODEL-CONTEXT / RENDERER-CACHE budget
 * (`historySemantics` projection, `useAiConversationStore` mirror) and must not
 * decide what the durable record keeps.
 *
 * These tests drive the REAL controller persistence boundary against a REAL
 * on-disk SQLite file (`node:sqlite`, the same schema the Rust commands use), so
 * a "restart" is a genuine close/reopen, not a fixture claim.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const CONV = 'main';

const state = vi.hoisted(() => ({
  db: null as any,
  failSave: false,
  failClear: false,
}));

const openDb = (path: string): DatabaseSync => {
  const db = new DatabaseSync(path);
  db.exec(
    'CREATE TABLE IF NOT EXISTS ai_conversations (' +
      'id TEXT PRIMARY KEY, project_id TEXT, title TEXT, messages TEXT, ' +
      'created_at INTEGER, updated_at INTEGER)'
  );
  return db;
};

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (command: string, args?: any) => {
      const db: DatabaseSync | null = state.db;
      switch (command) {
        case 'ai:getConversation': {
          const id = typeof args === 'string' ? args : args?.id;
          if (!db) return null;
          const row = db
            .prepare(
              'SELECT id, project_id, title, messages, created_at, updated_at FROM ai_conversations WHERE id = ?'
            )
            .get(String(id)) as any;
          if (!row) return null;
          return {
            id: String(row.id),
            projectId: row.project_id ?? null,
            title: row.title ?? 'Untitled',
            messages: JSON.parse(row.messages || '[]'),
            createdAt: Number(row.created_at),
            updatedAt: Number(row.updated_at),
          };
        }
        case 'ai:saveConversation': {
          if (state.failSave) throw new Error('injected durable save failure');
          const d = args ?? {};
          const now = Date.now();
          const messagesJson = JSON.stringify(Array.isArray(d.messages) ? d.messages : []);
          db!
            .prepare(
              'INSERT OR REPLACE INTO ai_conversations (id, project_id, title, messages, created_at, updated_at) ' +
                'VALUES (?, ?, ?, ?, COALESCE((SELECT created_at FROM ai_conversations WHERE id = ?), ?), ?)'
            )
            .run(d.id, d.projectId ?? null, d.title ?? 'Untitled', messagesJson, d.id, now, now);
          return { success: true, id: d.id };
        }
        case 'ai:listConversations': {
          if (!db) return [];
          return (
            db
              .prepare(
                'SELECT id, project_id, title, created_at, updated_at FROM ai_conversations ORDER BY updated_at DESC'
              )
              .all() as any[]
          ).map((r) => ({
            id: String(r.id),
            projectId: r.project_id ?? null,
            title: r.title ?? 'Untitled',
            createdAt: Number(r.created_at),
            updatedAt: Number(r.updated_at),
          }));
        }
        case 'ai:clearConversation': {
          if (state.failClear) throw new Error('injected durable clear failure');
          const id = typeof args === 'string' ? args : args?.id;
          db!.prepare('DELETE FROM ai_conversations WHERE id = ?').run(String(id));
          return true;
        }
        case 'settings:get':
          return { aiProvider: 'ollama', cloudProvider: 'openrouter' };
        case 'appState:get':
          return null;
        case 'appState:set':
          return true;
        default:
          return null;
      }
    }),
    listen: async () => () => {},
  },
}));

vi.mock('../lib/cloudProviderFactory', () => {
  const service = {
    isConfigured: () => false,
    getModel: () => 'p3-cloud-model',
    getProvider: () => 'openrouter',
    getProviderName: () => 'openrouter',
    async chat() {
      return { response: 'P3', content: 'P3', model: 'p3-cloud-model' };
    },
    async *streamChat() {
      yield 'P3';
    },
  };
  return {
    getCloudService: () => service,
    getCloudServiceWithFallback: () => service,
    createCloudServiceFor: () => service,
    initCloudServicesFromDB: vi.fn(async () => undefined),
    setCachedCloudProvider: vi.fn(),
  };
});

vi.mock('../lib/ollamaService', () => ({
  ollamaService: {
    checkHealth: vi.fn(async () => ({ healthy: true, availableModels: [] })),
    warmupEssentialModel: vi.fn(async () => undefined),
    async *streamChatResponse() {
      yield 'P3';
    },
    executeChatRequest: vi.fn(async () => ({
      content: 'P3',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: {},
    })),
  },
}));

import { agentController } from '../lib/agentController';
import {
  modelHistoryAssistantCharLimit,
  projectHistoryForModel,
} from '../lib/atlasRuntime/historySemantics';

let dir: string;
let dbPath: string;

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

function row(storageId: string): any | null {
  const r = state.db
    .prepare('SELECT messages FROM ai_conversations WHERE id = ?')
    .get(storageId) as any;
  return r ? JSON.parse(r.messages || '[]') : null;
}

function storedIds(storageId: string): string[] {
  return (row(storageId) ?? []).map((m: any) => m.messageId);
}

function userEntry(i: number, content = `m${i}`) {
  return {
    role: 'user' as const,
    kind: 'user' as const,
    content,
    messageId: `msg_p3_${i}`,
    projectId: undefined,
  };
}

async function append(
  conversationId: string,
  projectId: string | undefined,
  entries: any[],
  clearEpoch?: number
) {
  await (agentController as any).appendTurnEntries(
    { conversationId, projectId },
    entries,
    clearEpoch
  );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gn_p3_retention_'));
  dbPath = join(dir, 'scratch.db');
  state.db = openDb(dbPath);
  state.failSave = false;
  state.failClear = false;
  try {
    localStorage.clear();
  } catch {
    /* non-browser test environment */
  }
  // The controller is a singleton; a clear epoch from another test must not
  // leak into this one. Clearing the map restores the fresh conversation state.
  ((agentController as any).conversationClearEpoch as Map<string, number>).clear();
});

afterEach(() => {
  try {
    state.db?.close();
  } catch {
    /* already closed */
  }
  state.db = null;
  rmSync(dir, { recursive: true, force: true });
});

describe('P3 durable conversation retention', () => {
  it('1. 201 messages do not silently evict the oldest message', async () => {
    const entries = Array.from({ length: 201 }, (_, i) => userEntry(i));
    await append(CONV, undefined, entries);

    const stored = row(CONV);
    expect(stored).toHaveLength(201);
    expect(stored[0].messageId).toBe('msg_p3_0');
    expect(stored[0].content).toBe('m0');
    expect(stored[200].messageId).toBe('msg_p3_200');
  });

  it('2. more than 200,000 characters do not remove an earlier completed answer', async () => {
    const early = {
      role: 'assistant' as const,
      kind: 'assistant' as const,
      content: `EARLY-${'A'.repeat(6_300)}`,
      messageId: 'msg_p3_early',
    };
    await append(CONV, undefined, [early]);

    // 110 × 2,000 chars = 220,000 more, so the conversation is well past the
    // old per-conversation character target.
    const filler = Array.from({ length: 110 }, (_, i) =>
      userEntry(1_000 + i, `F${i}-${'x'.repeat(1_995)}`)
    );
    await append(CONV, undefined, filler);

    const stored = row(CONV);
    expect(stored).toHaveLength(111);
    expect(stored[0].messageId).toBe('msg_p3_early');
    expect(stored[0].content).toBe(early.content);
    const total = stored.reduce((n: number, m: any) => n + String(m.content).length, 0);
    expect(total).toBeGreaterThan(200_000);
  });

  it('3. P2 full-answer persistence remains byte-identical through the durable write', async () => {
    const answer = {
      role: 'assistant' as const,
      kind: 'assistant' as const,
      content: `FACTS\n${'- bullet of the completed answer\n'.repeat(220)}`,
      messageId: 'msg_p3_answer',
    };
    expect(answer.content.length).toBeGreaterThan(6_000);
    await append(CONV, undefined, [answer]);

    const stored = row(CONV);
    expect(stored).toHaveLength(1);
    expect(stored[0].content).toBe(answer.content);
    expect(sha256(stored[0].content)).toBe(sha256(answer.content));
    expect(stored[0].content.endsWith('…')).toBe(false);
  });

  it('4. model context remains independently bounded while storage is not', async () => {
    const history = Array.from({ length: 1_000 }, (_, i) =>
      i % 2 === 0
        ? { role: 'user' as const, kind: 'user' as const, content: `question ${i}` }
        : {
            role: 'assistant' as const,
            kind: 'assistant' as const,
            content: `ANSWER ${i} ${'y'.repeat(2_900)}`,
          }
    );
    await (agentController as any).saveContext({
      conversationId: 'modelctx',
      projectId: undefined,
      history: history.map((h, i) => ({ ...h, messageId: `msg_ctx_${i}` })),
    });

    // Durable: every message is kept.
    expect(row('modelctx')).toHaveLength(1_000);

    // Model: each assistant turn is projected to the pre-existing bound, and
    // only the newest turns are replayed (cloud policy maxHistoryTurns = 10).
    const projected = projectHistoryForModel(history as any, modelHistoryAssistantCharLimit('cloud'));
    const assistants = projected.filter((h) => h.role === 'assistant');
    expect(assistants).toHaveLength(500);
    for (const a of assistants) expect(a.content.length).toBeLessThanOrEqual(2_001);

    const promptSlice = projected.slice(-(10 + 1), -1);
    expect(promptSlice).toHaveLength(10);
    const durableChars = history.reduce((n, h) => n + h.content.length, 0);
    const promptChars = promptSlice.reduce((n, h) => n + h.content.length, 0);
    expect(promptChars).toBeLessThan(durableChars / 10);
  });

  it('5. restart preserves exact message ids and content', async () => {
    const entries = [
      userEntry(1, 'first question'),
      {
        role: 'assistant' as const,
        kind: 'assistant' as const,
        content: 'first answer',
        messageId: 'msg_p3_answer_1',
        metadata: { status: 'briefing' },
      },
    ];
    await append(CONV, undefined, entries);

    // REAL restart: close the file and reopen it.
    state.db.close();
    state.db = openDb(dbPath);

    const stored = row(CONV);
    expect(stored).toHaveLength(2);
    expect(stored[0].messageId).toBe('msg_p3_1');
    expect(stored[0].content).toBe('first question');
    expect(stored[1].messageId).toBe('msg_p3_answer_1');
    expect(stored[1].content).toBe('first answer');
    expect(stored[1].metadata).toEqual({ status: 'briefing' });
  });

  it('6. repeated saves do not duplicate earlier messages', async () => {
    const entries = [userEntry(1), userEntry(2), userEntry(3)];
    await append(CONV, undefined, entries);
    await append(CONV, undefined, entries.map((e) => ({ ...e })));

    const stored = row(CONV);
    expect(stored).toHaveLength(3);
    expect(new Set(stored.map((m: any) => m.messageId)).size).toBe(3);
  });

  it('7. portfolio / project histories remain isolated', async () => {
    await append(CONV, undefined, [userEntry(1, 'portfolio only')]);
    await append(CONV, A, [userEntry(2, 'alpha only')]);
    await append(CONV, B, [userEntry(3, 'bravo only')]);

    expect((row(CONV) ?? []).map((m: any) => m.content)).toEqual(['portfolio only']);
    expect((row(`${CONV}::${A}`) ?? []).map((m: any) => m.content)).toEqual(['alpha only']);
    expect((row(`${CONV}::${B}`) ?? []).map((m: any) => m.content)).toEqual(['bravo only']);
  });

  it('8. explicit Clear remains durable', async () => {
    await append(CONV, undefined, [userEntry(1)]);
    expect(row(CONV)).toHaveLength(1);

    await agentController.clearContext(CONV);

    expect(row(CONV)).toBeNull();
  });

  it('9. a failed Clear preserves the full transcript', async () => {
    await append(CONV, undefined, [userEntry(1), userEntry(2)]);
    state.failClear = true;

    await expect(agentController.clearContext(CONV)).rejects.toThrow();
    expect((row(CONV) ?? []).map((m: any) => m.content)).toEqual(['m1', 'm2']);
  });

  it('10. a stale asynchronous turn cannot resurrect cleared content', async () => {
    await append(CONV, undefined, [userEntry(1)]);
    await agentController.clearContext(CONV);
    expect(row(CONV)).toBeNull();

    // A turn that started BEFORE the clear still carries the old generation.
    await (agentController as any).saveContext({
      conversationId: CONV,
      projectId: undefined,
      clearEpoch: 0,
      history: [userEntry(1), userEntry(2)],
    });

    expect(row(CONV)).toBeNull();
  });

  it('11. status / briefing / review / handoff metadata survives the durable write', async () => {
    const metadata = {
      status: 'briefing',
      reviewId: 'review-1',
      handoff: 'meeting-task-review',
      sources: ['task-1', 'risk-2'],
    };
    await append(CONV, undefined, [
      {
        role: 'assistant' as const,
        kind: 'assistant' as const,
        content: 'A completed answer with provenance.',
        messageId: 'msg_p3_meta',
        metadata,
      },
    ]);

    const stored = row(CONV);
    expect(stored).toHaveLength(1);
    expect(stored[0].messageId).toBe('msg_p3_meta');
    expect(stored[0].metadata).toEqual(metadata);
  });
});
