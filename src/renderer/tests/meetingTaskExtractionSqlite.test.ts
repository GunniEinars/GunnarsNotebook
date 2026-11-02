/**
 * P-10 — the no-canonical-write claim, proved against an ACTUAL isolated SQLite
 * file.
 *
 * The service's only write seam in this harness is a real proposal INSERT into
 * an on-disk `atlas_action_proposals` table. Every canonical register the
 * contract protects (tasks, decisions, risks, RFIs, entity links, Activity and
 * the meeting row itself) is seeded and counted before and after, including a
 * second idempotent extraction.
 *
 * This is not a substitute for the Rust P-8a transaction; it proves the SERVICE
 * never reaches a canonical table, which is the P-10 claim.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  extractMeetingTasks,
  type MeetingTaskExtractionDeps,
} from '../lib/meetingMinutesTaskExtraction';

const RECIPIENT = { provider: 'openrouter', model: 'test-model', endpoint: 'openrouter' };
const CANONICAL_TABLES = [
  'tasks',
  'decisions',
  'risks',
  'rfis',
  'entity_links',
  'atlas_activity',
  'meeting_minutes',
];

let dir: string;
let dbPath: string;
let db: DatabaseSync;

function seed() {
  db.exec(`
    CREATE TABLE projects (
      id TEXT PRIMARY KEY, name TEXT, status TEXT, lifecycle TEXT
    );
    CREATE TABLE meeting_minutes (
      id TEXT PRIMARY KEY, project_id TEXT, data TEXT, meeting_date TEXT,
      meeting_title TEXT, meeting_no TEXT, language TEXT, title TEXT,
      created_at INTEGER, updated_at INTEGER
    );
    CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT);
    CREATE TABLE decisions (id TEXT PRIMARY KEY, text TEXT);
    CREATE TABLE risks (id TEXT PRIMARY KEY, title TEXT);
    CREATE TABLE rfis (id TEXT PRIMARY KEY, subject TEXT);
    CREATE TABLE entity_links (id TEXT PRIMARY KEY, from_id TEXT);
    CREATE TABLE atlas_activity (id TEXT PRIMARY KEY, summary TEXT);
    CREATE TABLE atlas_action_proposals (
      id TEXT PRIMARY KEY, project_id TEXT, source_kind TEXT,
      source_meeting_id TEXT, source_item_token TEXT, source_item_text_hash TEXT,
      source_quote_offset INTEGER, tool_name TEXT, tool_args TEXT, status TEXT,
      value_key TEXT, occurrence_id TEXT, result_type TEXT, result_id TEXT,
      created_at INTEGER
    );
  `);
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p1', 'Menningarhúsið', 'active', 'active');
  db.prepare(
    'INSERT INTO meeting_minutes VALUES (?,?,?,?,?,?,?,?,?,?)'
  ).run(
    'm1',
    'p1',
    JSON.stringify({
      date: '2026-03-12',
      language: 'is',
      items: [
        {
          id: 'i-1',
          itemNo: '1.1',
          topic: 'Steypa',
          content: 'Jón Jónsson á að steypa í kjallara. Frestur er 2026-03-20.',
          actionBy: 'Jón Jónsson',
          dateRequired: '2026-03-20',
        },
      ],
    }),
    '2026-03-12',
    'Samráðsfundur',
    '003',
    'is',
    'Samráðsfundur',
    1,
    1000,
  );
  for (const table of ['tasks', 'decisions', 'risks', 'rfis', 'entity_links', 'atlas_activity']) {
    const column = table === 'rfis' ? 'subject' : table === 'tasks' || table === 'risks' ? 'title' : table === 'decisions' ? 'text' : table === 'entity_links' ? 'from_id' : 'summary';
    db.prepare(`INSERT INTO ${table} (id, ${column}) VALUES (?, ?)`).run(`${table}-seed`, 'seed');
  }
}

function counts(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const table of CANONICAL_TABLES) {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as any;
    out[table] = Number(row.n);
  }
  return out;
}

function deps(replyText?: string): MeetingTaskExtractionDeps {
  let nextId = 1;
  return {
    async getMeeting(id) {
      const row = db
        .prepare('SELECT * FROM meeting_minutes WHERE id = ?')
        .get(id) as any;
      if (!row) return null;
      return {
        id: row.id,
        projectId: row.project_id,
        data: JSON.parse(row.data),
        meetingDate: row.meeting_date,
        meetingTitle: row.meeting_title,
        meetingNo: row.meeting_no,
        language: row.language,
        title: row.title,
        summary: '',
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      } as any;
    },
    async listMeetings() {
      return [await this.getMeeting('m1')].filter(Boolean) as any[];
    },
    async getProject(id) {
      const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as any;
      return row
        ? ({ ...row, projectNr: '26001' } as any)
        : null;
    },
    getRecipients: () => [RECIPIENT],
    getConfiguredProvider: () => 'openrouter',
    authorize: async () =>
      ({
        allowed: true,
        outcome: 'granted-request',
        notice: null,
        audit: {},
        authorization: {
          grantId: 'g1',
          scope: 'request',
          provider: 'openrouter',
          cloudProvider: RECIPIENT.provider,
          cloudModel: RECIPIENT.model,
          recipients: [RECIPIENT],
        },
      }) as any,
    isAuthorizationActive: () => true,
    chatCloud: async () => ({
      text:
        replyText ??
        JSON.stringify({
          proposals: [
            {
              candidate: 1,
              quote: 'steypa í kjallara',
              title: 'Steypa í kjallara',
              assignee: 'Jón Jónsson',
              datePhrase: '2026-03-20',
              certainty: 'confirmed',
            },
          ],
        }),
    }),
    chatLocal: async () => ({ text: '{}' }),
    async upsert(data: any) {
      const dedupe = `${data.meetingId}|${data.itemKey}|${data.quoteOffset}|${data.toolArgs?.title ?? ''}`;
      const existing = db
        .prepare('SELECT * FROM atlas_action_proposals WHERE id = ? OR (source_meeting_id = ? AND source_item_token = ? AND value_key = ?)')
        .get(`prop-${dedupe}`, data.meetingId, data.itemKey, data.toolArgs?.title ?? '') as any;
      if (existing) {
        return { disposition: 'existing', reason: 'already exists', proposal: existing } as any;
      }
      const id = `prop-${nextId++}`;
      db.prepare(
        'INSERT INTO atlas_action_proposals VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
      ).run(
        id,
        data.projectId,
        'meeting',
        data.meetingId,
        data.itemKey,
        'hash',
        data.quoteOffset,
        data.toolName,
        JSON.stringify(data.toolArgs),
        'pending',
        data.toolArgs?.title ?? '',
        data.occurrenceId ?? '',
        '',
        '',
        1,
      );
      const stored = db.prepare('SELECT * FROM atlas_action_proposals WHERE id = ?').get(id) as any;
      return { disposition: 'created', reason: '', proposal: stored } as any;
    },
    async listProposals(meetingId) {
      const rows = db
        .prepare('SELECT * FROM atlas_action_proposals WHERE source_meeting_id = ? ORDER BY id ASC')
        .all(meetingId) as any[];
      return {
        items: rows.map((row) => ({
          id: row.id,
          status: row.status,
          sourceKind: row.source_kind,
          sourceMeetingId: row.source_meeting_id,
          sourceItemToken: row.source_item_token,
          sourceItemTextHash: row.source_item_text_hash,
          sourceQuoteOffset: row.source_quote_offset,
          toolName: row.tool_name,
          toolArgs: row.tool_args,
          valueKey: row.value_key,
          occurrenceId: row.occurrence_id,
          resultType: row.result_type,
          resultId: row.result_id,
        })) as any,
        total: rows.length,
        limit: 200,
        offset: 0,
        truncated: false,
      };
    },
    async reconcile(meetingId) {
      const pending = db
        .prepare("SELECT COUNT(*) AS n FROM atlas_action_proposals WHERE source_meeting_id = ? AND status = 'pending'")
        .get(meetingId) as any;
      return {
        meetingId,
        examined: Number(pending.n),
        pending: Number(pending.n),
        promoted: 0,
        expired: 0,
        skipped: 0,
        truncated: false,
        nextCursor: null,
        rows: [],
      } as any;
    },
    now: () => 1_772_000_000_000,
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gn-p10-'));
  dbPath = join(dir, 'p10.db');
  db = new DatabaseSync(dbPath);
  seed();
});

afterEach(() => {
  db.close();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* noop */
  }
});

describe('P-10 against an isolated on-disk SQLite file', () => {
  it('writes only a proposal row and leaves every canonical table unchanged', async () => {
    const before = counts();
    const meetingBefore = db.prepare('SELECT * FROM meeting_minutes WHERE id = ?').get('m1') as any;
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps());
    const after = counts();

    expect(result.ok).toBe(true);
    expect(result.counts.created).toBe(1);
    for (const table of CANONICAL_TABLES) {
      expect(after[table], `${table} was written by extraction`).toBe(before[table]);
    }
    const meetingAfter = db.prepare('SELECT * FROM meeting_minutes WHERE id = ?').get('m1') as any;
    expect(meetingAfter).toEqual(meetingBefore);
    const proposals = db.prepare('SELECT * FROM atlas_action_proposals').all() as any[];
    expect(proposals).toHaveLength(1);
    expect(proposals[0].status).toBe('pending');
    expect(proposals[0].tool_name).toBe('create_task');
  });

  it('is idempotent on a second run and still writes no canonical row', async () => {
    await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps());
    const before = counts();
    const result = await extractMeetingTasks({ meetingId: 'm1', engine: 'cloud' }, deps());
    const after = counts();

    expect(result.dispositions.map((d) => d.disposition)).toEqual(['existing']);
    expect(result.counts.existing).toBe(1);
    const proposals = db.prepare('SELECT * FROM atlas_action_proposals').all() as any[];
    expect(proposals).toHaveLength(1);
    for (const table of CANONICAL_TABLES) {
      expect(after[table], `${table} was written by the repeat extraction`).toBe(before[table]);
    }
  });

  it('persists TWO proposals for one saved item and stays idempotent on re-extraction', async () => {
    // The frozen benchmark's two-action item, against a real proposal table.
    const twoAction = {
      id: 'i-9',
      itemNo: '5.1',
      topic: 'Verkáætlun og tilboð',
      content:
        'Tvær aðgerðir fyrir 18. nóvember 2026: Jón Jónsson uppfærir verkáætlun og Anna Jónsdóttir sendir tilboðsefni.',
      actionBy: '',
      dateRequired: '2026-11-18',
    };
    db.prepare(
      'INSERT INTO meeting_minutes VALUES (?,?,?,?,?,?,?,?,?,?)'
    ).run(
      'm2',
      'p1',
      JSON.stringify({ date: '2026-11-10', language: 'is', items: [twoAction] }),
      '2026-11-10',
      'Samráðsfundur',
      '007',
      'is',
      'Samráðsfundur',
      2,
      2000,
    );
    const text = JSON.stringify({
      proposals: [
        {
          candidate: 1,
          quote: 'Jón Jónsson uppfærir verkáætlun',
          title: 'Uppfæra verkáætlun',
          assignee: 'Jón Jónsson',
          certainty: 'confirmed',
        },
        {
          candidate: 1,
          quote: 'Anna Jónsdóttir sendir tilboðsefni',
          title: 'Senda tilboðsefni',
          assignee: 'Anna Jónsdóttir',
          certainty: 'confirmed',
        },
      ],
    });

    const before = counts();
    const result = await extractMeetingTasks({ meetingId: 'm2', engine: 'cloud' }, deps(text));
    expect(result.ok).toBe(true);
    expect(result.counts.created).toBe(2);
    expect(result.refusals).toEqual([]);

    const rows = db
      .prepare('SELECT * FROM atlas_action_proposals WHERE source_meeting_id = ? ORDER BY source_quote_offset')
      .all('m2') as any[];
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.status)).toEqual(['pending', 'pending']);
    expect(rows.map((row) => row.source_item_token)).toEqual(['id:i-9', 'id:i-9']);
    expect(rows[0].source_quote_offset).not.toBe(rows[1].source_quote_offset);
    expect(rows.map((row) => row.value_key)).toEqual(['Uppfæra verkáætlun', 'Senda tilboðsefni']);
    const args = rows.map((row) => JSON.parse(row.tool_args));
    expect(args.map((a) => a.dueDate)).toEqual(['2026-11-18', '2026-11-18']);

    // A second identical extraction adds NOTHING — same evidence, same identity.
    const repeat = await extractMeetingTasks({ meetingId: 'm2', engine: 'cloud' }, deps(text));
    expect(repeat.dispositions.map((d) => d.disposition)).toEqual(['existing', 'existing']);
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM atlas_action_proposals WHERE source_meeting_id = ?').get('m2') as any,
    ).toMatchObject({ n: 2 });

    // Still no canonical write: extraction is proposals only.
    const after = counts();
    for (const table of CANONICAL_TABLES) {
      expect(after[table], `${table} was written by multi-action extraction`).toBe(before[table]);
    }
  });
});
