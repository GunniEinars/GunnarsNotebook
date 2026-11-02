/**
 * v3.79.38-rc.1 — CONTROLLED INTERNAL RELEASE RETENTION CONTRACT.
 *
 * `sweepDurableConversations` used to run automatically after every successful
 * conversation save and could delete WHOLE conversations by age (90 days) or by
 * the 20-per-project cap. For this controlled internal release the automatic
 * destructive sweep is DISABLED; explicit Clear Chat and deliberate deletion
 * remain.
 *
 * These tests drive the REAL controller persistence boundary against a REAL
 * on-disk SQLite file (`node:sqlite`, the same table shape the Rust commands
 * use), so the durable assertions are made against persisted rows, not a mock's
 * internal bookkeeping. Several cases also prove the old policy WOULD have
 * deleted the row, so the guard cannot pass vacuously.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const CONV = 'release-conv';
const DAY = 24 * 60 * 60 * 1000;

const state = vi.hoisted(() => ({
  db: null as any,
  failClear: false,
  commands: [] as string[],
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
      state.commands.push(command);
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
    getModel: () => 'release-cloud-model',
    getProvider: () => 'openrouter',
    getProviderName: () => 'openrouter',
    async chat() {
      return { response: 'OK', content: 'OK', model: 'release-cloud-model' };
    },
    async *streamChat() {
      yield 'OK';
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
      yield 'OK';
    },
    executeChatRequest: vi.fn(async () => ({
      content: 'OK',
      agentName: 'Ollama',
      toolCalls: [],
      metadata: {},
    })),
  },
}));

import { agentController } from '../lib/agentController';
import {
  AUTOMATIC_DURABLE_CONVERSATION_SWEEP_ENABLED,
  maybeSweepDurableConversations,
  type ConversationRetentionIo,
} from '../lib/conversationRetentionSweep';
import { applyRetention } from '../lib/conversationRetention';
import {
  modelHistoryAssistantCharLimit,
  projectHistoryForModel,
} from '../lib/atlasRuntime/historySemantics';

let dir: string;
let dbPath: string;

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

function row(storageId: string): any[] | null {
  const r = state.db
    .prepare('SELECT messages FROM ai_conversations WHERE id = ?')
    .get(storageId) as any;
  return r ? JSON.parse(r.messages || '[]') : null;
}

function seed(storageId: string, projectId: string | null, updatedAt: number, messages: any[] = []) {
  state.db
    .prepare(
      'INSERT OR REPLACE INTO ai_conversations (id, project_id, title, messages, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(storageId, projectId, 'Seeded', JSON.stringify(messages), updatedAt, updatedAt);
}

function countRows(): number {
  return Number(
    (state.db.prepare('SELECT COUNT(*) AS n FROM ai_conversations').get() as any).n
  );
}

function userEntry(i: number, content = `m${i}`) {
  return {
    role: 'user' as const,
    kind: 'user' as const,
    content,
    messageId: `msg_release_${i}`,
  };
}

async function append(conversationId: string, projectId: string | undefined, entries: any[]) {
  await (agentController as any).appendTurnEntries({ conversationId, projectId }, entries, undefined);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gn_release_retention_'));
  dbPath = join(dir, 'scratch.db');
  state.db = openDb(dbPath);
  state.failClear = false;
  state.commands = [];
  try {
    localStorage.clear();
  } catch {
    /* non-browser test environment */
  }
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

describe('v3.79.38-rc.1 release retention policy', () => {
  it('1. the internal-release configuration does not invoke destructive sweeping', async () => {
    expect(AUTOMATIC_DURABLE_CONVERSATION_SWEEP_ENABLED).toBe(false);

    let listed = 0;
    let removed = 0;
    const io: ConversationRetentionIo = {
      async list() {
        listed += 1;
        return [{ id: 'ancient', projectId: A, updatedAt: Date.now() - 400 * DAY }];
      },
      async load() {
        return null;
      },
      async remove() {
        removed += 1;
      },
      async save() {
        /* no-op */
      },
    };

    const result = await maybeSweepDurableConversations(io);
    expect(result.deleted).toEqual([]);
    expect(listed).toBe(0);
    expect(removed).toBe(0);
  });

  it('2. an ordinary turn never lists the store for sweeping and never clears a conversation', async () => {
    seed('ancient', null, Date.now() - 400 * DAY, [userEntry(1, 'ancient')]);
    state.commands = [];

    await append(CONV, undefined, [userEntry(2, 'ordinary turn')]);

    expect(state.commands).not.toContain('ai:listConversations');
    expect(state.commands).not.toContain('ai:clearConversation');
    expect(row('ancient')).not.toBeNull();
  });

  it('3. a conversation older than 90 days survives an ordinary turn (the old rule would drop it)', async () => {
    const oldAt = Date.now() - 100 * DAY;
    seed('old_conversation', A, oldAt, [userEntry(1, 'old durable content')]);

    // Non-vacuous: the pure policy DOES drop it from the same metadata.
    const wouldDrop = applyRetention(
      [{ id: 'old_conversation', projectId: A, lastActivity: oldAt, messages: [] }],
      { now: Date.now() }
    );
    expect(wouldDrop.droppedConversations).toEqual(['old_conversation']);

    await append(CONV, undefined, [userEntry(2, 'new turn')]);

    const stored = row('old_conversation');
    expect(stored).toHaveLength(1);
    expect(stored![0].content).toBe('old durable content');
  });

  it('4. more than 20 conversations for one project are not automatically deleted', async () => {
    const now = Date.now();
    for (let i = 0; i < 25; i += 1) {
      seed(`proj_a_${i}`, A, now - i * 1_000, [userEntry(i, `project a ${i}`)]);
    }

    // Non-vacuous: the 20-cap policy would drop the five oldest.
    const wouldDrop = applyRetention(
      Array.from({ length: 25 }, (_, i) => ({
        id: `proj_a_${i}`,
        projectId: A,
        lastActivity: now - i * 1_000,
        messages: [],
      })),
      { now }
    );
    expect(wouldDrop.droppedConversations).toHaveLength(5);

    await append(CONV, A, [userEntry(99, 'new project a turn')]);

    for (let i = 0; i < 25; i += 1) {
      expect(row(`proj_a_${i}`)).not.toBeNull();
    }
    expect(countRows()).toBe(26);
  });

  it('5. new conversation turns append correctly without dropping earlier messages', async () => {
    await append(CONV, undefined, [userEntry(1), userEntry(2)]);
    await append(CONV, undefined, [userEntry(3)]);

    const stored = row(CONV)!;
    expect(stored.map((m) => m.content)).toEqual(['m1', 'm2', 'm3']);
    expect(new Set(stored.map((m) => m.messageId)).size).toBe(3);
  });

  it('6. explicit Clear Chat remains effective', async () => {
    await append(CONV, undefined, [userEntry(1)]);
    expect(row(CONV)).toHaveLength(1);

    await agentController.clearContext(CONV);

    expect(row(CONV)).toBeNull();
  });

  it('7. a stale turn cannot resurrect cleared data', async () => {
    await append(CONV, undefined, [userEntry(1)]);
    await agentController.clearContext(CONV);
    expect(row(CONV)).toBeNull();

    await (agentController as any).saveContext({
      conversationId: CONV,
      projectId: undefined,
      clearEpoch: 0,
      history: [userEntry(1), userEntry(2)],
    });

    expect(row(CONV)).toBeNull();
  });

  it('8. project-scoped histories remain isolated', async () => {
    await append(CONV, undefined, [userEntry(1, 'portfolio only')]);
    await append(CONV, A, [userEntry(2, 'alpha only')]);
    await append(CONV, B, [userEntry(3, 'bravo only')]);

    expect((row(CONV) ?? []).map((m) => m.content)).toEqual(['portfolio only']);
    expect((row(`${CONV}::${A}`) ?? []).map((m) => m.content)).toEqual(['alpha only']);
    expect((row(`${CONV}::${B}`) ?? []).map((m) => m.content)).toEqual(['bravo only']);
  });

  it('9. a full assistant answer is stored byte-identical', async () => {
    const answer = `FACTS\n${'- a complete answer line\n'.repeat(300)}`;
    expect(answer.length).toBeGreaterThan(6_000);

    await append(CONV, undefined, [
      {
        role: 'assistant',
        kind: 'assistant',
        content: answer,
        messageId: 'msg_release_full_answer',
      } as any,
    ]);

    const stored = row(CONV)!;
    expect(stored).toHaveLength(1);
    expect(stored[0].content).toBe(answer);
    expect(sha256(stored[0].content)).toBe(sha256(answer));
  });

  it('10. model context remains independently bounded while the durable row is not', async () => {
    const history = Array.from({ length: 600 }, (_, i) =>
      i % 2 === 0
        ? { role: 'user' as const, kind: 'user' as const, content: `question ${i}` }
        : {
            role: 'assistant' as const,
            kind: 'assistant' as const,
            content: `ANSWER ${i} ${'z'.repeat(2_900)}`,
          }
    );
    await (agentController as any).saveContext({
      conversationId: 'modelctx',
      projectId: undefined,
      history: history.map((h, i) => ({ ...h, messageId: `msg_ctx_${i}` })),
    });

    expect(row('modelctx')).toHaveLength(600);

    const projected = projectHistoryForModel(
      history as any,
      modelHistoryAssistantCharLimit('cloud')
    );
    const assistants = projected.filter((h) => h.role === 'assistant');
    for (const a of assistants) expect(a.content.length).toBeLessThanOrEqual(2_001);

    const promptSlice = projected.slice(-(10 + 1), -1);
    expect(promptSlice).toHaveLength(10);
    const durableChars = history.reduce((n, h) => n + h.content.length, 0);
    const promptChars = promptSlice.reduce((n, h) => n + h.content.length, 0);
    expect(promptChars).toBeLessThan(durableChars / 10);
  });
});
