/**
 * Production-protection snapshotting for native harnesses.
 *
 * Every native harness that boots the real binary must be able to prove it left
 * PRODUCTION state byte-for-byte untouched. Hashing file CONTENT would mean
 * reading a multi-hundred-MB WebView2 profile on every run; instead the digest
 * is over each file's (relative path, size, mtime). Any write at all changes one
 * of those, so an unchanged digest is a strong, cheap "not touched" proof.
 *
 * Read-only: it never creates, writes, or repairs anything.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const PROD_IDENTIFIER = 'com.gunnar.notebook';

/** The two production roots Tauri uses: Roaming (data) and Local (WebView profile). */
export function productionRoots() {
  const roamingBase = process.env.APPDATA || '';
  const localBase = process.env.LOCALAPPDATA || '';
  return {
    data: join(roamingBase, PROD_IDENTIFIER),
    local: join(localBase, PROD_IDENTIFIER),
  };
}

/**
 * Walk `dir` and return a metadata digest. `{ exists, files, bytes, digest }`.
 * A missing directory is `exists:false, digest:'(absent)'` — a valid state to
 * compare against (if it stayed absent, nothing was created).
 */
export function snapshotTree(dir) {
  if (!existsSync(dir)) return { exists: false, files: 0, bytes: 0, digest: '(absent)' };
  const entries = [];
  let bytes = 0;
  const walk = (current) => {
    let items;
    try { items = readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const item of items) {
      const full = join(current, item.name);
      if (item.isDirectory()) {
        walk(full);
      } else if (item.isFile()) {
        let st;
        try { st = statSync(full); } catch { continue; }
        entries.push(`${relative(dir, full).replace(/\\/g, '/')}\0${st.size}\0${st.mtimeMs}`);
        bytes += st.size;
      }
    }
  };
  walk(dir);
  entries.sort();
  const digest = createHash('sha256').update(entries.join('\n')).digest('hex');
  return { exists: true, files: entries.length, bytes, digest };
}

export function collectProductionSnapshot() {
  const roots = productionRoots();
  return { roots, data: snapshotTree(roots.data), local: snapshotTree(roots.local) };
}

/**
 * Compare two snapshots. Returns `{ dataChanged, localChanged, detail }` where a
 * change is a differing exists/digest. Never throws on absence.
 */
export function compareProductionSnapshot(before, after) {
  const same = (a, b) => a.exists === b.exists && a.digest === b.digest;
  return {
    dataChanged: !same(before.data, after.data),
    localChanged: !same(before.local, after.local),
    before,
    after,
  };
}
