/**
 * P3 — measurement harness for durable conversation retention.
 *
 * This measures the CURRENT SQLite row representation (`ai_conversations.messages`
 * is a JSON text blob read/written whole) at the sizes the P3 review asks about:
 * 200, 500 and 1,000 messages with long assistant answers.
 *
 * It uses the SAME operations the production code performs:
 *   • load  = SELECT messages + JSON.parse            (conversation_load / getContext)
 *   • append= SELECT + parse + push + stringify + save (appendTurnEntries → saveContext)
 *   • save  = stringify + INSERT OR REPLACE            (conversation_save)
 *   • model projection = the per-message assistant bound + slide window
 *                        (projectHistoryForModel + policy.maxHistoryTurns)
 *
 * It is a measurement artifact, not a test. Run with:
 *   node .e2e-tauri/one-atlas-retention-perf.mjs
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(HERE, '..', 'docs', 'acceptance-evidence', '2026-11-02-one-atlas-durable-retention');

const SIZES = [200, 500, 1000];
const RUNS = 15;
const ASSISTANT_CHARS = 2000; // the pre-existing cloud projection bound
const USER_CHARS = 200;

function makeDb(path) {
  const db = new DatabaseSync(path);
  db.exec(
    'CREATE TABLE IF NOT EXISTS ai_conversations (' +
      'id TEXT PRIMARY KEY, project_id TEXT, title TEXT, messages TEXT, ' +
      'created_at INTEGER, updated_at INTEGER)'
  );
  return db;
}

function messages(count) {
  return Array.from({ length: count }, (_, i) =>
    i % 2 === 0
      ? { role: 'user', content: `Q${i}: ${'q'.repeat(USER_CHARS)}`, messageId: `msg_${i}` }
      : {
          role: 'assistant',
          kind: 'assistant',
          content: `A${i}: ${'a'.repeat(ASSISTANT_CHARS)}`,
          messageId: `msg_${i}`,
        }
  );
}

function save(db, id, list) {
  const now = Date.now();
  const json = JSON.stringify(list);
  db.prepare(
    'INSERT OR REPLACE INTO ai_conversations (id, project_id, title, messages, created_at, updated_at) ' +
      'VALUES (?, ?, ?, ?, COALESCE((SELECT created_at FROM ai_conversations WHERE id = ?), ?), ?)'
  ).run(id, null, id, json, id, now, now);
  return json.length;
}

function load(db, id) {
  const row = db
    .prepare('SELECT messages FROM ai_conversations WHERE id = ?')
    .get(id);
  return JSON.parse(row.messages);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function time(fn) {
  const t0 = process.hrtime.bigint();
  const result = fn();
  const t1 = process.hrtime.bigint();
  return { ms: Number(t1 - t0) / 1e6, result };
}

/** The production model projection: bound each assistant, then slide the window. */
function project(list, assistantLimit, historyLimit) {
  const replayed = list.filter((m) => String(m.content ?? '').trim().length > 0);
  const bounded = replayed.map((m) =>
    m.role === 'assistant' && m.content.length > assistantLimit
      ? { ...m, content: `${m.content.slice(0, assistantLimit)}…` }
      : m
  );
  const window = bounded.slice(-(historyLimit + 1), -1);
  return {
    entries: window.length,
    chars: window.reduce((n, m) => n + m.content.length, 0),
    projectedAllChars: bounded.reduce((n, m) => n + m.content.length, 0),
    durableChars: list.reduce((n, m) => n + String(m.content).length, 0),
  };
}

const dir = mkdtempSync(join(tmpdir(), 'gn_p3_perf_'));
const dbPath = join(dir, 'perf.db');
const db = makeDb(dbPath);
const report = {
  measuredAt: new Date().toISOString(),
  method:
    'node:sqlite against the exact ai_conversations schema, using the same SELECT + JSON.parse + push + ' +
    'JSON.stringify + INSERT OR REPLACE operations as conversation_load / appendTurnEntries / conversation_save. ' +
    'No production database was opened. The model projection applies the production per-message assistant ' +
    'bound (cloud 2,000 chars) and the cloud maxHistoryTurns window (10).',
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
  },
  sizes: [],
  runsPerPoint: RUNS,
  assistantChars: ASSISTANT_CHARS,
};

try {
  for (const size of SIZES) {
    const id = `perf-${size}`;
    const list = messages(size);
    const jsonChars = save(db, id, list);

    const loadTimes = [];
    for (let i = 0; i < RUNS; i++) {
      const { ms, result } = time(() => load(db, id));
      if (result.length !== size) throw new Error(`load length ${result.length} !== ${size}`);
      loadTimes.push(ms);
    }

    const appendTimes = [];
    for (let i = 0; i < RUNS; i++) {
      const { ms } = time(() => {
        const current = load(db, id);
        current.push({
          role: 'user',
          content: `appended ${i}`,
          messageId: `msg_append_${i}_${size}`,
        });
        save(db, id, current);
      });
      appendTimes.push(ms);
    }

    // Restore the exact size after the append runs.
    save(db, id, list);
    const fullSaveTimes = [];
    for (let i = 0; i < RUNS; i++) {
      fullSaveTimes.push(time(() => save(db, id, list)).ms);
    }

    const projection = project(list, ASSISTANT_CHARS, 10);
    const dbBytes = statSync(dbPath).size;

    report.sizes.push({
      messages: size,
      storedJsonChars: jsonChars,
      dbFileBytes: dbBytes,
      loadMsMedian: Number(median(loadTimes).toFixed(2)),
      appendMsMedian: Number(median(appendTimes).toFixed(2)),
      fullSaveMsMedian: Number(median(fullSaveTimes).toFixed(2)),
      projection,
    });
  }
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(JSON.stringify(report, null, 2));
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, 'performance.json'), JSON.stringify(report, null, 2), 'utf8');
