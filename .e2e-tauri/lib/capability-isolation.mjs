/**
 * Self-contained isolated data root for the capability-verification harness.
 *
 * The harness boots the REAL built application against a COPY of the production
 * database. For the app to decrypt the copied provider credentials, the copy
 * must be accompanied by the SAME per-installation `.encryption_salt` the
 * ciphertext was produced under — otherwise `encryption.rs::decrypt_field`
 * returns a `__DECRYPTION_FAILED__:` marker and the provider key is (correctly)
 * refused. `GUNNARS_DATA_DIR` and `GUNNARS_DB_PATH` are BOTH set so the app is
 * fully self-contained: SQLite + WAL/SHM, the WebView2 profile (localStorage),
 * the document library and the salt all resolve under ONE temp root.
 *
 * Nothing here ever touches production: sources are READ only, every write is
 * inside the temp root, and `removeIsolatedRoot` deletes the whole root.
 */

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';

/** The production salt filename, relative to the app-data root. */
export const PRODUCTION_SALT_DIR = 'gunnars-notebook';
export const PRODUCTION_SALT_FILE = '.encryption_salt';

/** The prefix every capability temp root / file carries. */
export const CAPABILITY_TEMP_PREFIX = 'gn_capability_';

/** Production `.encryption_salt`, honoring an explicit APPDATA when provided. */
export function productionSaltPath(appData = process.env.APPDATA || join(os.homedir(), 'AppData', 'Roaming')) {
  return join(appData, PRODUCTION_SALT_DIR, PRODUCTION_SALT_FILE);
}

/** Create a fresh, uniquely-named temp root with its `database/` subdirectory. */
export function createIsolatedRoot(prefix = CAPABILITY_TEMP_PREFIX, { tmpDir = os.tmpdir() } = {}) {
  const root = mkdtempSync(join(tmpDir, prefix));
  mkdirSync(join(root, 'database'), { recursive: true });
  return root;
}

/**
 * Copy the SQLite database + WAL/SHM from `sourceDb` into `<root>/database/`.
 * Returns the isolated DB path. Only ever READS `sourceDb` and its siblings.
 */
export function copyDatabaseIntoRoot({ root, sourceDb }) {
  const dbPath = join(root, 'database', 'gunnars.db');
  const copied = [];
  for (const suffix of ['', '-wal', '-shm']) {
    const src = sourceDb + suffix;
    if (!existsSync(src)) continue;
    copyFileSync(src, dbPath + suffix);
    copied.push(suffix || '.db');
  }
  return { dbPath, copied };
}

/**
 * Copy the per-installation salt into the isolated root. The copy's salt must be
 * the one the copied ciphertext was encrypted under; a missing source is
 * reported (not thrown) so the caller can classify it — but for a copy of the
 * real database the salt MUST exist.
 */
export function copySaltIntoRoot({ root, saltSource }) {
  const dest = join(root, PRODUCTION_SALT_FILE);
  if (!saltSource || !existsSync(saltSource)) return { copied: false, path: dest, source: saltSource ?? null };
  copyFileSync(saltSource, dest);
  return { copied: true, path: dest, source: saltSource, bytes: statSync(dest).size };
}

/**
 * Remove the isolated root and everything under it. Best-effort with retries:
 * WebView2 and SQLite release their handles asynchronously, so a first attempt
 * can hit a Windows lock. Returns a boolean rather than throwing.
 */
export function removeIsolatedRoot(root, { retries = 5, delayMs = 300 } = {}) {
  if (!root) return true;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      if (!existsSync(root)) return true;
    } catch {
      /* locked — retry */
    }
    // Synchronous busy-wait keeps this dependency-free; the delay is tiny and
    // only occurs while releasing handles.
    const until = Date.now() + delayMs;
    while (Date.now() < until) {
      /* spin */
    }
  }
  return !existsSync(root);
}

/**
 * Remove any capability temp artefacts left behind by an earlier crashed run.
 * Only names carrying the `gn_capability_` prefix are touched; anything else in
 * the temp directory is left alone. Returns the removed names.
 */
export function cleanupStaleCapabilityTemp({ tmpDir = os.tmpdir() } = {}) {
  const removed = [];
  let entries = [];
  try {
    entries = readdirSync(tmpDir);
  } catch {
    return removed;
  }
  for (const name of entries) {
    if (!name.startsWith(CAPABILITY_TEMP_PREFIX)) continue;
    const full = join(tmpDir, name);
    try {
      rmSync(full, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
      removed.push(name);
    } catch {
      /* in use by a live process — leave it */
    }
  }
  return removed;
}

/**
 * Verify the PRODUCTION database + salt were not modified, given a pre/post
 * snapshot of `{ exists, size, mtimeMs }`. Returns `{ unchanged, changed[] }`.
 */
export function productionUnchanged(before, after) {
  const changed = [];
  for (const key of Object.keys(before || {})) {
    const a = before[key];
    const b = (after || {})[key];
    if (!a || !b) {
      changed.push(`${key}: missing`);
      continue;
    }
    if (a.exists !== b.exists || a.size !== b.size || a.mtimeMs !== b.mtimeMs) {
      changed.push(`${key}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
    }
  }
  return { unchanged: changed.length === 0, changed };
}

/** Snapshot one file's identity (never its contents). */
export function fileIdentity(path) {
  if (!existsSync(path)) return { exists: false, size: 0, mtimeMs: 0 };
  const s = statSync(path);
  return { exists: true, size: s.size, mtimeMs: s.mtimeMs };
}
