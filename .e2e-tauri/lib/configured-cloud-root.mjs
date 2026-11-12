/**
 * Run a live harness against the CONFIGURED cloud route, not an environment key.
 *
 * ONE ATLAS is cloud-first. The owner's selected provider, model and credential
 * must be the thing under test, and they must not be changed by a harness.
 *
 * This helper prepares a DISPOSABLE root whose `settings` row is a consistent
 * copy of the installed application's row. The provider keys travel as the same
 * encrypted ciphertext, and the encryption salt is copied as a FILE. Neither is
 * read, decrypted, printed or hashed here: the application decrypts its own
 * credential at boot, exactly as it does in production.
 *
 * Safety:
 *   - the source database is opened read-only for a VACUUM INTO copy;
 *   - every write targets the copy under ROOT, never the live path;
 *   - outbound messaging is neutralised in the copy;
 *   - volatile telemetry/conversations are cleared so a harness counts its own
 *     turns, not the owner's history;
 *   - business rows are left untouched, and the harness only reads/creates its
 *     own synthetic project.
 */
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { neutraliseOutbound } from '../neutralise-outbound.mjs';

export const USE_CONFIGURED_CLOUD = process.env.GNN_USE_CONFIGURED_CLOUD === '1';

const PROD_DB = () =>
  join(process.env.APPDATA ?? '', 'com.gunnar.notebook', 'database', 'gunnars.db');
const PROD_SALT = () =>
  join(process.env.APPDATA ?? '', 'gunnars-notebook', '.encryption_salt');

function refuseLive(path, label) {
  if (/[\\/]com\.gunnar\.notebook[\\/]database[\\/]gunnars\.db$/i.test(path)) {
    throw new Error(`refusing to modify the LIVE ${label}: ${path}`);
  }
}

function consistentCopy(source, destination) {
  // VACUUM INTO gives a single consistent file even if the installed app is
  // open with WAL pages. The source connection is read-only.
  if (existsSync(destination)) rmSync(destination, { force: true });
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec(`VACUUM INTO '${destination.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
}

export function prepareConfiguredCloudRoot({
  root,
  dbPath,
  log = console.log,
  preserveCommunications = false,
}) {
  if (!USE_CONFIGURED_CLOUD) {
    return { credential: 'isolated test-provider override; never printed', configured: false };
  }
  const sourceDb = PROD_DB();
  const sourceSalt = PROD_SALT();
  if (!existsSync(sourceDb)) throw new Error('the configured settings database was not found');
  if (!existsSync(sourceSalt)) throw new Error('the configured encryption salt was not found');
  refuseLive(dbPath, 'database');

  mkdirSync(join(root, 'database'), { recursive: true });
  consistentCopy(sourceDb, dbPath);
  copyFileSync(sourceSalt, join(root, '.encryption_salt'));

  neutraliseOutbound(dbPath, log);

  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA foreign_keys = OFF');
    const cleared = [];
    for (const table of [
      'ai_conversations',
      'ai_model_performance',
      'ai_operations_log',
      'agent_action_log',
      'agent_approvals',
      'scheduled_intents',
      'atlas_action_proposals',
      // A workflow that must reason over the real communications ledger keeps
      // it; the default remains cleared so an ordinary acceptance counts only
      // its own turn.
      ...(preserveCommunications ? [] : ['communications']),
      'communication_sync_state',
      'meeting_intelligence',
    ]) {
      try {
        db.exec(`DELETE FROM ${table}`);
        cleared.push(table);
      } catch {
        /* table may not exist on an older copy; leave it */
      }
    }
    try {
      db.exec('UPDATE settings SET backup_enabled = 0');
    } catch {
      /* column absent; scheduled backup startup still respects its own default */
    }
    log(`configured cloud copy prepared (${cleared.length} volatile table(s) cleared); encrypted credential and salt copied, never read`);
  } finally {
    db.close();
  }

  return {
    credential: 'configured route: encrypted credential and salt copied as ciphertext; never read or printed',
    configured: true,
  };
}
