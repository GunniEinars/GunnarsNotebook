/**
 * Records belong in the database. Preferences may stay in the browser.
 *
 * Three services kept real user data in **localStorage alone**: site photos
 * (records, while the images sat on disk), the decision and action tracker, and
 * the project state manager's decisions and action items. The last two are
 * mirrored to `app_state` by `durableState`. Their old producer,
 * `aiIntegration.processMeetingNoteWithAI`, was retired by V-10 containment and
 * is analysis-only now — so no automatic writer creates these records.
 *
 * localStorage is per-install browser storage: in no backup, surviving no
 * reinstall, invisible to every Rust-side reader. A user could take a "full
 * backup", restore onto a new machine, and find those records gone with nothing
 * to say they had existed.
 *
 * This holds the line. Every localStorage key must be either a known UI
 * preference or a known cache; anything else has to justify itself by being
 * added to one of those lists, which is the moment to ask whether it is really
 * a record.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const SRC = path.resolve(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['tests', 'bindings', 'node_modules'].includes(e.name)) continue;
      walk(p, out);
    } else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/**
 * Keys whose loss costs the user nothing — a view mode, a collapsed group, a
 * dismissed hint. Backing these up would carry one machine's habits onto
 * another, which is worse than losing them.
 */
const UI_PREFERENCES = [
  'theme',
  'notes-view-mode',
  'tasks_collapsedGroups',
  'tasks_groupByPhase',
  'gunnars-local-mode-hint-dismissed',
  'catchup-kb-id',
];

/**
 * Derived data, rebuildable from something that IS backed up, or dev-only.
 * `user_preferences` writes to its own SQLite table, so the localStorage copy
 * is a cache. The living brief is NOT here any more (Stage 6 Phase 5): it is a
 * transient projection and must never write to localStorage — a reintroduced
 * `gunnars_notebook_briefs` write now fails this test as unclassified.
 */
const CACHES = [
  'vector_store_index',
  'indexed_documents',
  'token_limits',
  'gunnars_mock_data',
  'user_preferences',
];

describe('no user record lives only in the browser', () => {
  const files = walk(SRC);

  it('every localStorage key is a known preference or a known cache', () => {
    const found = new Map<string, string>();
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      src.split('\n').forEach((line, i) => {
        const m = line.match(/localStorage\.setItem\(\s*['"`]([^'"`]+)/);
        if (m) found.set(m[1], `${path.relative(SRC, f)}:${i + 1}`);
      });
    }
    expect(found.size, 'no localStorage writes found — the scan has gone stale').toBeGreaterThan(0);

    const unclassified = [...found.entries()]
      .filter(([k]) => !UI_PREFERENCES.includes(k) && !CACHES.includes(k))
      .map(([k, where]) => `${k} (${where})`);

    expect(
      unclassified,
      'a new localStorage key: if it is a RECORD use durableState, if it is a preference add it above'
    ).toEqual([]);
  });

  it('the three that were records no longer write to localStorage directly', () => {
    // Photos moved to the site_photos table (v27); the other two go through
    // durableState, which mirrors them to app_state (v28).
    const all = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    for (const key of [
      'gunnars_notebook_photos',
      'gunnars_notebook_decisions_actions',
      'gunnars_notebook_projects',
    ]) {
      const direct = new RegExp(`localStorage\\.setItem\\(\\s*['"\`]${key}`);
      expect(direct.test(all), `${key} is writing straight to localStorage again`).toBe(false);
    }
  });
});

describe('the durable keys are backed by a real table', () => {
  const RUST = path.resolve(SRC, '../../src-tauri/src');

  it('app_state exists and is not excluded from the backup', () => {
    const db = fs.readFileSync(path.join(RUST, 'database.rs'), 'utf8');
    expect(db).toContain('APP_STATE_V28_MIGRATION');
    expect(db).toContain('CREATE TABLE IF NOT EXISTS app_state');

    const backup = fs.readFileSync(path.join(RUST, 'backup.rs'), 'utf8');
    // The EXCLUDED_TABLES literal itself, not everything up to `fn is_excluded`
    // — that wider slice now also spans REPLACE_ON_RESTORE, which legitimately
    // names `app_state` (3.71.1).
    const start = backup.indexOf('pub const EXCLUDED_TABLES');
    const excluded = backup.slice(start, backup.indexOf('];', start));
    expect(excluded).not.toContain('app_state');
    expect(excluded).not.toContain('site_photos');

    // And it must be REPLACED rather than skipped. `app_state` holds one row per
    // key with the whole document in `value`, so under the additive
    // `INSERT OR IGNORE` a restore onto a machine that had ever written that key
    // kept the LOCAL document and counted the backup's as "already present" —
    // measured, and the reason this line exists.
    const replace = backup.slice(
      backup.indexOf('pub const REPLACE_ON_RESTORE'),
      backup.indexOf('fn replaces_on_restore')
    );
    expect(replace).toContain('app_state');
  });

  it('site photo records have their own table', () => {
    const db = fs.readFileSync(path.join(RUST, 'database.rs'), 'utf8');
    expect(db).toContain('SITE_PHOTOS_V27_MIGRATION');
    expect(db).toContain('CREATE TABLE IF NOT EXISTS site_photos');
  });

  it('durable state is hydrated at boot, or a restore shows this machine stale', () => {
    const app = fs.readFileSync(path.join(SRC, 'App.tsx'), 'utf8');
    expect(app).toContain('hydrateAllDurableState()');
  });
});
