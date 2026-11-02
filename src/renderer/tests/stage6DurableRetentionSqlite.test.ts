/**
 * ATLAS RUNTIME STAGE 6 — PHASE 2 (B1): durable retention against a REAL SQLite
 * file, with a REAL restart.
 *
 * The `ai_conversations` schema and the four commands' SQL are mirrored here so
 * the retention orchestrator runs against an actual on-disk SQLite table (the
 * same shape `conversation_save` / `_load` / `_list` / `_delete` read and write)
 * in a scratch temp file — never the production database. The final case CLOSES
 * and REOPENS the file, which is a genuine restart: pruned rows and trimmed
 * message arrays must not reappear.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: vi.fn(), listen: async () => () => {} },
}));

import {
  sweepDurableConversations,
  type ConversationRetentionIo,
} from '../lib/conversationRetentionSweep';

const PROJECT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROJECT_B = 'bbbbbbbb-2222-4222-8222-222222222222';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let dir: string;
let dbPath: string;
let db: DatabaseSync;

function open(path: string): DatabaseSync {
  const d = new DatabaseSync(path);
  d.exec(
    'CREATE TABLE IF NOT EXISTS ai_conversations (' +
      'id TEXT PRIMARY KEY, project_id TEXT, title TEXT, messages TEXT, ' +
      'created_at INTEGER, updated_at INTEGER)'
  );
  return d;
}

/** The exact IO the four conversation commands provide, over real SQL. */
function makeIo(database: DatabaseSync): ConversationRetentionIo {
  return {
    async list() {
      return (
        database
          .prepare(
            'SELECT id, project_id, title, created_at, updated_at FROM ai_conversations ORDER BY updated_at DESC'
          )
          .all() as any[]
      ).map((r) => ({
        id: String(r.id),
        projectId: r.project_id ?? null,
        updatedAt: Number(r.updated_at),
      }));
    },
    async load(id) {
      const r = database
        .prepare('SELECT id, project_id, title, messages FROM ai_conversations WHERE id = ?')
        .get(id) as any;
      if (!r) return null;
      return {
        id: String(r.id),
        projectId: r.project_id ?? null,
        title: r.title ?? undefined,
        updatedAt: 0,
        messages: JSON.parse(r.messages || '[]'),
      };
    },
    async remove(id) {
      database.prepare('DELETE FROM ai_conversations WHERE id = ?').run(id);
    },
    async save(rec) {
      const now = Date.now();
      const messagesJson = JSON.stringify(rec.messages ?? []);
      database
        .prepare(
          'INSERT OR REPLACE INTO ai_conversations (id, project_id, title, messages, created_at, updated_at) ' +
            'VALUES (?, ?, ?, ?, COALESCE((SELECT created_at FROM ai_conversations WHERE id = ?), ?), ?)'
        )
        .run(rec.id, rec.projectId ?? null, rec.title ?? 'Untitled', messagesJson, rec.id, now, now);
    },
  };
}

function seed(id: string, projectId: string, updatedAt: number, messageCount: number) {
  const messages = Array.from({ length: messageCount }, (_, i) => ({
    role: 'user',
    content: `${id}-m${i}`,
    timestamp: i,
  }));
  db.prepare(
    'INSERT INTO ai_conversations (id, project_id, title, messages, created_at, updated_at) VALUES (?,?,?,?,?,?)'
  ).run(id, projectId, id, JSON.stringify(messages), updatedAt, updatedAt);
}

function count(projectId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) AS n FROM ai_conversations WHERE project_id = ?')
    .get(projectId) as any;
  return Number(row.n);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gn_stage6_retention_'));
  dbPath = join(dir, 'scratch.db');
  db = open(dbPath);
});

afterEach(() => {
  try {
    db.close();
  } catch {
    /* already closed */
  }
  rmSync(dir, { recursive: true, force: true });
});

describe('durable retention on a real scratch SQLite database (B1)', () => {
  it('bounds the table per project and never touches another project', async () => {
    const now = Date.now();
    for (let i = 0; i < 25; i++) seed(`a${i}`, PROJECT_A, now - (25 - i) * HOUR, 2);
    seed('b-only', PROJECT_B, now - 40 * DAY, 2);
    expect(count(PROJECT_A)).toBe(25);

    await sweepDurableConversations(makeIo(db), {
      now,
      protectConversationId: 'a24',
      policy: { maxConversationsPerProject: 20 },
    });

    expect(count(PROJECT_A)).toBeLessThanOrEqual(21); // cap + protected active
    expect(count(PROJECT_B)).toBe(1);
    const removed = db
      .prepare('SELECT COUNT(*) AS n FROM ai_conversations WHERE id = ?')
      .get('a0') as any;
    expect(Number(removed.n)).toBe(0);
  });

  it('physically removes age-expired rows', async () => {
    const now = Date.now();
    seed('old', PROJECT_A, now - 100 * DAY, 1);
    seed('fresh', PROJECT_A, now - DAY, 1);

    await sweepDurableConversations(makeIo(db), { now, policy: { maxAgeDays: 90 } });

    expect(db.prepare('SELECT id FROM ai_conversations WHERE id = ?').get('old')).toBeUndefined();
    expect(db.prepare('SELECT id FROM ai_conversations WHERE id = ?').get('fresh')).toBeDefined();
  });

  it('keeps every message on disk, and a restart keeps them (P3)', async () => {
    const now = Date.now();
    seed('long', PROJECT_A, now - HOUR, 220);

    await sweepDurableConversations(makeIo(db), {
      now,
      policy: { maxMessagesPerConversation: 200 },
    });

    const stored = db
      .prepare('SELECT messages FROM ai_conversations WHERE id = ?')
      .get('long') as any;
    // P3 — the message bound is a model/cache budget, not a storage rule.
    expect((JSON.parse(stored.messages) as unknown[]).length).toBe(220);

    // REAL restart: close the file, reopen it, and read again.
    db.close();
    db = open(dbPath);
    const afterRestart = db
      .prepare('SELECT messages FROM ai_conversations WHERE id = ?')
      .get('long') as any;
    expect((JSON.parse(afterRestart.messages) as unknown[]).length).toBe(220);
  });

  it('a full restart does not resurrect pruned rows', async () => {
    const now = Date.now();
    for (let i = 0; i < 25; i++) seed(`a${i}`, PROJECT_A, now - (25 - i) * HOUR, 1);
    seed('expired', PROJECT_A, now - 200 * DAY, 1);

    await sweepDurableConversations(makeIo(db), {
      now,
      protectConversationId: 'a24',
      policy: { maxAgeDays: 90, maxConversationsPerProject: 20 },
    });
    expect(count(PROJECT_A)).toBeLessThanOrEqual(21);

    // Restart.
    db.close();
    db = open(dbPath);

    const rows = db
      .prepare('SELECT id FROM ai_conversations WHERE project_id = ?')
      .all(PROJECT_A) as any[];
    expect(rows.length).toBeLessThanOrEqual(21);
    expect(rows.map((r) => r.id)).not.toContain('expired');
    expect(rows.map((r) => r.id)).not.toContain('a0');
  });

  it('protects the active conversation from whole deletion AND from message eviction (P3)', async () => {
    const now = Date.now();
    seed('active', PROJECT_A, now - 60 * DAY, 250);
    for (let i = 0; i < 24; i++) seed(`a${i}`, PROJECT_A, now - (24 - i) * HOUR, 1);

    await sweepDurableConversations(makeIo(db), {
      now,
      protectConversationId: 'active',
      policy: { maxConversationsPerProject: 20, maxMessagesPerConversation: 200 },
    });

    const active = db
      .prepare('SELECT messages FROM ai_conversations WHERE id = ?')
      .get('active') as any;
    expect(active).toBeDefined();
    expect((JSON.parse(active.messages) as unknown[]).length).toBe(250);
  });
});
