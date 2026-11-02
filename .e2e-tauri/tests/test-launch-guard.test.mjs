/**
 * Fail-closed native-launch guard — the regression gate.
 *
 * Every case here asserts that a REFUSED launch never starts a process: the
 * guard resolves the plan synchronously before `spawn()`. Two cases are the
 * incident itself: (a) no isolation variable at all (the failed PowerShell
 * prefix), and (b) a production-root candidate. Both must throw.
 *
 * Run: node --test .e2e-tauri/tests/test-launch-guard.test.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import {
  DISPOSABLE_MARKER,
  NativeLaunchRefused,
  assertDisposableTestRoot,
  buildVerifiedLaunchEnv,
  createDisposableTestRoot,
  removeDisposableTestRoot,
  resolveIsolationPlan,
  spawnIsolatedApp,
} from '../lib/test-launch-guard.mjs';
import { productionRoots } from '../lib/prod-protection.mjs';

const created = [];
function tempRoot(prefix = 'gn_guard_test_') {
  const root = mkdtempSync(join(os.tmpdir(), prefix));
  created.push(root);
  return root;
}

after(() => {
  for (const root of created) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 2 }); } catch { /* best effort */ }
  }
});

function expectRefused(fn, code) {
  try {
    fn();
    assert.fail('expected the launch guard to refuse');
  } catch (error) {
    assert.ok(error instanceof NativeLaunchRefused, `expected NativeLaunchRefused, got ${error}`);
    if (code) assert.equal(error.code, code, `expected code ${code}, got ${error.code}: ${error.message}`);
    return error;
  }
}

// ── The incident, replayed ──────────────────────────────────────────────────

test('an ABSENT isolation variable refuses before any process starts', () => {
  expectRefused(() => resolveIsolationPlan({}), 'ISOLATION_REQUIRED');
  expectRefused(() => spawnIsolatedApp({ appExe: process.execPath, env: {} }), 'ISOLATION_REQUIRED');
});

test('a PRODUCTION data root is refused', () => {
  const { data } = productionRoots();
  expectRefused(() => resolveIsolationPlan({ GUNNARS_DATA_DIR: data }), 'ROOT_IS_PRODUCTION');
});

test('a PRODUCTION database path is refused', () => {
  const { data } = productionRoots();
  const db = join(data, 'database', 'gunnars.db');
  expectRefused(() => resolveIsolationPlan({ GUNNARS_DB_PATH: db }), 'ROOT_IS_PRODUCTION');
});

test('a PRODUCTION WebView2 profile is refused', () => {
  const { local } = productionRoots();
  const root = tempRoot('gn_guard_profile_');
  expectRefused(
    () => resolveIsolationPlan({
      GUNNARS_DATA_DIR: root,
      WEBVIEW2_USER_DATA_FOLDER: join(local, 'EBWebView'),
    }),
    'PATH_IS_PRODUCTION',
  );
});

test('an ancestor of production (for example APPDATA itself) is refused', () => {
  const { data } = productionRoots();
  expectRefused(() => resolveIsolationPlan({ GUNNARS_DATA_DIR: dirname(data) }), 'ROOT_IS_PRODUCTION');
  expectRefused(() => resolveIsolationPlan({ GUNNARS_DATA_DIR: process.env.APPDATA }), 'ROOT_IS_PRODUCTION');
});

// ── Malformed / missing configuration ───────────────────────────────────────

test('an EMPTY isolation variable refuses rather than falling through', () => {
  expectRefused(() => resolveIsolationPlan({ GUNNARS_DATA_DIR: '' }), 'PATH_MISSING');
  expectRefused(() => resolveIsolationPlan({ GUNNARS_DATA_DIR: '   ' }), 'PATH_MISSING');
  expectRefused(() => resolveIsolationPlan({ GUNNARS_DB_PATH: '' }), 'PATH_MISSING');
  expectRefused(
    () => resolveIsolationPlan({ GUNNARS_DATA_DIR: tempRoot(), WEBVIEW2_USER_DATA_FOLDER: ' ' }),
    'PATH_MISSING',
  );
});

test('a RELATIVE or malformed path refuses', () => {
  expectRefused(() => resolveIsolationPlan({ GUNNARS_DATA_DIR: 'relative/root' }), 'ROOT_MALFORMED');
  expectRefused(() => resolveIsolationPlan({ GUNNARS_DB_PATH: 'relative/gunnars.db' }), 'PATH_MALFORMED');
  expectRefused(() => resolveIsolationPlan({ GUNNARS_DATA_DIR: `${tempRoot()}\0x` }), 'ROOT_MALFORMED');
});

test('a non-disposable absolute path (the user profile / a drive root) refuses', () => {
  // The home directory CONTAINS the production root, so the stronger overlap
  // rule fires first; either refusal is correct and neither launches.
  const homeError = expectRefused(() => resolveIsolationPlan({ GUNNARS_DATA_DIR: os.homedir() }));
  assert.ok(
    homeError.code === 'ROOT_IS_PRODUCTION' || homeError.code === 'ROOT_NOT_DISPOSABLE',
    `unexpected refusal code ${homeError.code}`,
  );
  const driveRoot = `${process.env.SystemDrive || 'C:'}\\`;
  expectRefused(() => resolveIsolationPlan({ GUNNARS_DATA_DIR: driveRoot }), 'ROOT_NOT_DISPOSABLE');
});

test('a DB outside the declared root is refused', () => {
  const root = tempRoot('gn_guard_root_');
  const other = tempRoot('gn_guard_other_');
  expectRefused(
    () => resolveIsolationPlan({
      GUNNARS_DATA_DIR: root,
      GUNNARS_DB_PATH: join(other, 'gunnars.db'),
    }),
    'PATH_OUTSIDE_ROOT',
  );
});

test('a profile in a SIBLING disposable temp directory is accepted', () => {
  const parent = tempRoot('gn_guard_parent_');
  const dataRoot = join(parent, 'data');
  const profile = join(parent, 'webview2');
  const plan = resolveIsolationPlan({
    GUNNARS_DATA_DIR: dataRoot,
    WEBVIEW2_USER_DATA_FOLDER: profile,
  });
  assert.equal(plan.profilePath.toLowerCase(), profile.toLowerCase());
  expectRefused(
    () => resolveIsolationPlan({
      GUNNARS_DATA_DIR: dataRoot,
      WEBVIEW2_USER_DATA_FOLDER: join(os.homedir(), 'profile'),
    }),
    'PATH_OUTSIDE_ROOT',
  );
});

// ── Positive cases and the inherited-environment trap ──────────────────────

test('a disposable temp root is accepted and yields the verified plan', () => {
  const root = tempRoot('gn_guard_ok_');
  const plan = resolveIsolationPlan({ GUNNARS_DATA_DIR: root });
  assert.equal(plan.root.toLowerCase(), root.toLowerCase());
  assert.equal(plan.source, 'GUNNARS_DATA_DIR');
});

test('a temp DB path establishes the root from its parent (the app’s own precedence)', () => {
  const root = tempRoot('gn_guard_db_');
  const db = join(root, 'gunnars.db');
  const plan = resolveIsolationPlan({ GUNNARS_DB_PATH: db });
  assert.equal(plan.root.toLowerCase(), root.toLowerCase());
  assert.equal(plan.dbPath.toLowerCase(), db.toLowerCase());
  assert.equal(plan.source, 'GUNNARS_DB_PATH');
  assert.equal(plan.sharedTempRoot, false);
});

test('a legacy DB directly in %TEMP% is accepted as a SHARED temp root, never a cleanup target', () => {
  const db = join(os.tmpdir(), `gn_guard_shared_${process.pid}.db`);
  const plan = resolveIsolationPlan({ GUNNARS_DB_PATH: db });
  assert.equal(plan.sharedTempRoot, true);
  // The shared temp directory itself is NOT a run-owned root.
  expectRefused(() => assertDisposableTestRoot(os.tmpdir()), 'ROOT_NOT_DISPOSABLE');
  expectRefused(() => removeDisposableTestRoot(os.tmpdir()), 'ROOT_NOT_DISPOSABLE');
});

test('an INHERITED production-root variable is stripped and cannot substitute for the call', () => {
  const { data } = productionRoots();
  const previous = {
    GUNNARS_DATA_DIR: process.env.GUNNARS_DATA_DIR,
    GUNNARS_DB_PATH: process.env.GUNNARS_DB_PATH,
    WEBVIEW2_USER_DATA_FOLDER: process.env.WEBVIEW2_USER_DATA_FOLDER,
  };
  process.env.GUNNARS_DATA_DIR = data; // the stale/dangerous ambient value
  try {
    const root = tempRoot('gn_guard_inherit_');
    const db = join(root, 'gunnars.db');
    const { env, plan } = buildVerifiedLaunchEnv({ GUNNARS_DB_PATH: db });
    assert.equal(plan.root.toLowerCase(), root.toLowerCase());
    assert.equal(env.GUNNARS_DATA_DIR, undefined, 'the inherited production root must be stripped');
    assert.equal(env.GUNNARS_DB_PATH.toLowerCase(), db.toLowerCase());

    // And with NO explicit isolation, the inherited value is not accepted.
    expectRefused(() => buildVerifiedLaunchEnv({}), 'ISOLATION_REQUIRED');
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('a non-temp root without the marker is refused; the marker positively identifies it', () => {
  // The repository's test directory is deliberately OUTSIDE the OS temp tree,
  // so temp-based acceptance cannot mask the marker rule.
  const repoFixture = join(dirname(fileURLToPath(import.meta.url)), 'guard-fixture');
  expectRefused(() => assertDisposableTestRoot(repoFixture), 'ROOT_NOT_DISPOSABLE');

  const marked = createDisposableTestRoot('gn_guard_marked_');
  created.push(marked);
  assert.equal(existsSync(join(marked, DISPOSABLE_MARKER)), true);
  assert.doesNotThrow(() => assertDisposableTestRoot(marked));
});

// ── Destructive cleanup is limited to positively identified roots ──────────

test('removeDisposableTestRoot refuses production and deletes only a verified root', () => {
  const { data } = productionRoots();
  expectRefused(() => removeDisposableTestRoot(data), 'ROOT_IS_PRODUCTION');
  assert.equal(existsSync(data), true, 'the production root must still exist');

  const root = tempRoot('gn_guard_cleanup_');
  assert.equal(removeDisposableTestRoot(root), true);
  assert.equal(existsSync(root), false);
});
