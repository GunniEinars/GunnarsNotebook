/**
 * Read-only helpers over the ISOLATED harness database.
 *
 * A native harness proves a turn by reading what the app PERSISTED, not by
 * trusting the chat bubble it just rendered. These readers are shared so every
 * harness asks the same question of the same tables (`ai_conversations`,
 * `ai_operations_log`), and so the parsers cannot drift apart.
 *
 * Every function opens the database READ-ONLY and is safe while the app is
 * running (WAL). Nothing here writes.
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

function readOnly(dbPath) {
  if (!dbPath || !existsSync(dbPath)) return null;
  try {
    return new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return null;
  }
}

/** All messages of the newest conversation, or [] when none is readable. */
export function readConversationMessages(dbPath) {
  const db = readOnly(dbPath);
  if (!db) return [];
  try {
    const row = db.prepare('SELECT messages FROM ai_conversations ORDER BY updated_at DESC LIMIT 1').get();
    if (!row?.messages) return [];
    const parsed = JSON.parse(String(row.messages));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  } finally {
    try { db.close(); } catch { /* noop */ }
  }
}
/** The newest assistant message, with its tool calls and parsed metadata. */
export function readLatestAssistant(dbPath) {
  const assistants = readConversationMessages(dbPath).filter((m) => m?.role === 'assistant');
  const last = assistants[assistants.length - 1];
  if (!last) return null;
  return normaliseAssistant(last);
}

/**
 * The newest assistant ANSWER — excluding a `claim_correction` entry.
 *
 * A corrected turn stores the answer and the correction as two typed history
 * entries; the correction is last, so reading "the last assistant message"
 * inspects the correction and misses the answer's metadata (including the
 * app-authored reconciliation coverage). This reads the answer that the
 * correction is about.
 */
export function readLatestAssistantAnswer(dbPath) {
  const assistants = readConversationMessages(dbPath).filter(
    (m) => m?.role === 'assistant' && m?.kind !== 'claim_correction'
  );
  const last = assistants[assistants.length - 1];
  if (!last) return null;
  return normaliseAssistant(last);
}

function normaliseAssistant(last) {
  let metadata = last.metadata ?? null;
  if (typeof metadata === 'string') {
    try {
      metadata = JSON.parse(metadata);
    } catch {
      metadata = { raw: metadata };
    }
  }
  return {
    content: String(last.content ?? ''),
    toolCalls: Array.isArray(last.toolCalls)
      ? last.toolCalls.map((c) => ({ name: String(c?.name ?? ''), args: c?.args ?? {} }))
      : [],
    metadata,
  };
}
/** The newest durable operation log row for one entity. */
export function readOperationLogForEntity(dbPath, entityId) {
  if (!entityId) return null;
  const db = readOnly(dbPath);
  if (!db) return null;
  try {
    return db.prepare(
      'SELECT id, tool_name, entity_type, entity_id, action FROM ai_operations_log WHERE entity_id = ? ORDER BY ts DESC LIMIT 1',
    ).get(entityId) ?? null;
  } catch {
    return null;
  } finally {
    try { db.close(); } catch { /* noop */ }
  }
}

/** Every operation log row whose tool name matches, newest first (bounded). */
export function readOperationsByTool(dbPath, toolName, limit = 20) {
  const db = readOnly(dbPath);
  if (!db) return [];
  try {
    return db.prepare(
      'SELECT id, tool_name, entity_type, entity_id, action FROM ai_operations_log WHERE tool_name = ? ORDER BY ts DESC LIMIT ?',
    ).all(toolName, limit) ?? [];
  } catch {
    return [];
  } finally {
    try { db.close(); } catch { /* noop */ }
  }
}
