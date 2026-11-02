/**
 * The ONE fail-closed guard for every development / native-acceptance launch.
 *
 * WHY THIS EXISTS — a real incident, not a hypothetical:
 *
 * A direct diagnostic launch of a freshly built (unbundled) binary was started
 * from PowerShell with the isolation variable as a command PREFIX. The prefix
 * assignment failed, so the child process inherited NOTHING and the app fell
 * back to the production data root (`%APPDATA%\com.gunnar.notebook`) and the
 * production WebView2 profile. It opened the real database, started
 * `llama-server`, and was killed ~25 s later. No business row changed, but no
 * pre-launch hash existed, so byte-identical preservation could not be proved.
 *
 * A launch into the real user's data must be IMPOSSIBLE by accident, so this
 * module turns isolation into a precondition:
 *
 *   1. an EXPLICIT isolation path must be configured by the launch call itself
 *      (an inherited/ambient value is not accepted);
 *   2. the resolved data root must be positively disposable — under the OS temp
 *      directory, or carrying the `.gn-e2e-disposable` marker;
 *   3. the production data root and WebView2 profile are refused, and so is any
 *      ancestor of them (e.g. `%APPDATA%` itself);
 *   4. the DB and profile paths must belong to that root (or, for the profile,
 *      to a disposable temp location the driver may have created);
 *   5. a blank, relative or malformed path refuses BEFORE any process starts.
 *
 * The app itself already derives every mutable path from ONE root
 * (`src-tauri/src/paths.rs`): `GUNNARS_DATA_DIR`, or the parent of
 * `GUNNARS_DB_PATH`. This guard therefore never invents a second root model —
 * it validates the root the app will actually use.
 *
 * `env` passed by a harness is the ONLY source of isolation: inherited
 * `GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH` / `WEBVIEW2_USER_DATA_FOLDER` values
 * are stripped first, so a stale shell variable can never override (or
 * silently substitute for) the harness's explicit intent.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { basename, dirname, isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { productionRoots } from './prod-protection.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');

/** Marker that positively identifies a harness-owned disposable root. */
export const DISPOSABLE_MARKER = '.gn-e2e-disposable';

/** The three variables that decide where a launch reads and writes. */
export const ISOLATION_ENV_KEYS = Object.freeze([
  'GUNNARS_DATA_DIR',
  'GUNNARS_DB_PATH',
  'WEBVIEW2_USER_DATA_FOLDER',
]);

/**
 * A refused launch. Carries a stable `code` so a caller (and a test) can assert
 * WHY it refused without matching prose.
 */
export class NativeLaunchRefused extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'NativeLaunchRefused';
    this.code = code;
  }
}

function refuse(code, message) {
  throw new NativeLaunchRefused(code, message);
}

function trimmed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function canonical(path) {
  return resolve(path).replace(/[\\/]+$/, '');
}

function comparePath(path) {
  const canonicalPath = canonical(path);
  return process.platform === 'win32' ? canonicalPath.toLowerCase() : canonicalPath;
}

/** Is `child` equal to or inside `parent`? Separator-boundary aware. */
function isWithin(parent, child) {
  const rel = relative(comparePath(parent), comparePath(child));
  if (rel === '') return true;
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function tempBase() {
  return process.env.TEMP || process.env.TMP || os.tmpdir();
}

function isUnderTemp(path) {
  return isWithin(tempBase(), path) || isWithin(os.tmpdir(), path);
}

function hasDisposableMarker(root) {
  try {
    return statSync(join(root, DISPOSABLE_MARKER)).isFile();
  } catch {
    return false;
  }
}

/**
 * The production roots, for error text and refusal. Reuses the ONE definition
 * (`prod-protection.mjs`) rather than re-deriving `%APPDATA%` here.
 */
export function productionRootPaths() {
  return productionRoots();
}

/**
 * Validate ONE root as a disposable test location and return it canonically.
 *
 * Refuses: blank/whitespace, relative, drive/share root, the user profile, a
 * drive-wide parent such as `%APPDATA%` / `%LOCALAPPDATA%`, the repository root,
 * production (or anything containing production), and anything that cannot be
 * positively identified as disposable (not under temp and no marker).
 *
 * A non-existent path is allowed ONLY when it is under temp (a harness may
 * create it immediately before launch). A marker-based root must exist.
 */
export function assertDisposableTestRoot(
  root,
  { purpose = 'test data root', allowSharedTempBase = false } = {},
) {
  const value = trimmed(root);
  if (!value) {
    refuse('ROOT_MISSING', `${purpose} is empty — refusing to launch the application`);
  }
  if (value.includes('\0')) {
    refuse('ROOT_MALFORMED', `${purpose} contains a NUL byte — refusing to launch`);
  }
  if (!isAbsolute(value)) {
    refuse('ROOT_MALFORMED', `${purpose} must be an absolute path (got "${value}") — refusing to launch`);
  }

  const resolved = canonical(value);
  if (resolved === parsePath(resolved).root) {
    refuse('ROOT_NOT_DISPOSABLE', `${purpose} "${resolved}" is a filesystem root — refusing to launch`);
  }

  const { data: prodData, local: prodLocal } = productionRoots();
  const protectedPaths = [
    ['production data root', prodData],
    ['production WebView2 profile', prodLocal],
  ];
  for (const [label, protectedPath] of protectedPaths) {
    if (!protectedPath) continue;
    if (isWithin(protectedPath, resolved) || isWithin(resolved, protectedPath)) {
      refuse(
        'ROOT_IS_PRODUCTION',
        `${purpose} "${resolved}" overlaps the ${label} (${protectedPath}) — refusing to launch`,
      );
    }
  }

  const forbiddenAncestors = [
    ['the user profile', os.homedir()],
    ['APPDATA', process.env.APPDATA || ''],
    ['LOCALAPPDATA', process.env.LOCALAPPDATA || ''],
    ['the repository root', REPO_ROOT],
  ];
  for (const [label, forbidden] of forbiddenAncestors) {
    if (!forbidden) continue;
    if (comparePath(resolved) === comparePath(forbidden)) {
      refuse(
        'ROOT_NOT_DISPOSABLE',
        `${purpose} "${resolved}" is ${label} — refusing to launch`,
      );
    }
  }

  // The OS temp directory ITSELF is shared, not harness-owned. It is accepted
  // only for the legacy single-file shape (`GUNNARS_DB_PATH` directly in temp,
  // which the app derives its root from) and is NEVER an accepted cleanup
  // target — `removeDisposableTestRoot` keeps the default, so it refuses here.
  if (comparePath(resolved) === comparePath(tempBase())) {
    if (!allowSharedTempBase) {
      refuse(
        'ROOT_NOT_DISPOSABLE',
        `${purpose} "${resolved}" is the shared OS temp directory, not a run-owned root ` +
          `— refusing to launch`,
      );
    }
    return resolved;
  }

  const disposable = isUnderTemp(resolved) || hasDisposableMarker(resolved);
  if (!disposable) {
    refuse(
      'ROOT_NOT_DISPOSABLE',
      `${purpose} "${resolved}" is not positively disposable (not under "${tempBase()}" ` +
        `and no ${DISPOSABLE_MARKER} marker) — refusing to launch`,
    );
  }

  if (existsSync(resolved)) {
    let info;
    try {
      info = statSync(resolved);
    } catch {
      info = null;
    }
    if (info && !info.isDirectory()) {
      refuse('ROOT_MALFORMED', `${purpose} "${resolved}" is not a directory — refusing to launch`);
    }
  }

  return resolved;
}

function assertPathInsideRoot(pathValue, root, { key, required, insideRootOrTemp = false }) {
  const value = trimmed(pathValue);
  if (!value) {
    if (required) refuse('PATH_MISSING', `${key} is empty — refusing to launch the application`);
    return null;
  }
  if (value.includes('\0')) refuse('PATH_MALFORMED', `${key} contains a NUL byte — refusing to launch`);
  if (!isAbsolute(value)) {
    refuse('PATH_MALFORMED', `${key} must be an absolute path (got "${value}") — refusing to launch`);
  }
  const resolved = canonical(value);

  const { data: prodData, local: prodLocal } = productionRoots();
  for (const [label, protectedPath] of [
    ['production data root', prodData],
    ['production WebView2 profile', prodLocal],
  ]) {
    if (protectedPath && (isWithin(protectedPath, resolved) || isWithin(resolved, protectedPath))) {
      refuse('PATH_IS_PRODUCTION', `${key} "${resolved}" overlaps the ${label} — refusing to launch`);
    }
  }
  if (!isWithin(root, resolved) && !(insideRootOrTemp && isUnderTemp(resolved))) {
    refuse(
      'PATH_OUTSIDE_ROOT',
      `${key} "${resolved}" is outside the isolated root "${root}" — refusing to launch`,
    );
  }
  return resolved;
}

/**
 * Resolve and validate the isolation plan for one launch.
 *
 * The root is the path the APP will actually use (`paths.rs` precedence):
 * `GUNNARS_DATA_DIR` when set, else the parent of `GUNNARS_DB_PATH`. The DB and
 * profile, when explicitly configured, must live under that root.
 *
 * Returns `{ root, dbPath, profilePath, source }` where `source` names the
 * variable that established the root.
 */
export function resolveIsolationPlan(env = {}) {
  const dataDirRaw = env.GUNNARS_DATA_DIR;
  const dbRaw = env.GUNNARS_DB_PATH;
  const profileRaw = env.WEBVIEW2_USER_DATA_FOLDER;

  for (const [key, raw] of [
    ['GUNNARS_DATA_DIR', dataDirRaw],
    ['GUNNARS_DB_PATH', dbRaw],
    ['WEBVIEW2_USER_DATA_FOLDER', profileRaw],
  ]) {
    if (raw !== undefined && raw !== null && String(raw).trim() === '') {
      refuse(
        'PATH_MISSING',
        `${key} is present but empty — refusing to launch the application (an empty ` +
          `isolation variable must never fall back to the production root)`,
      );
    }
  }

  let root;
  let source;
  let sharedTempRoot = false;
  if (trimmed(dataDirRaw)) {
    root = assertDisposableTestRoot(dataDirRaw, { purpose: 'GUNNARS_DATA_DIR' });
    source = 'GUNNARS_DATA_DIR';
  } else if (trimmed(dbRaw)) {
    if (!isAbsolute(trimmed(dbRaw))) {
      refuse(
        'PATH_MALFORMED',
        `GUNNARS_DB_PATH must be an absolute path (got "${dbRaw}") — refusing to launch`,
      );
    }
    root = assertDisposableTestRoot(dirname(canonical(dbRaw)), {
      purpose: 'the parent of GUNNARS_DB_PATH',
      // Legacy single-file isolation: many harnesses place the DB directly in
      // %TEMP%. The app then derives library/logs from %TEMP% too. That is still
      // isolated from production, but it is NOT a run-owned root, so cleanup
      // may never target it.
      allowSharedTempBase: true,
    });
    sharedTempRoot = comparePath(root) === comparePath(tempBase());
    source = 'GUNNARS_DB_PATH';
  } else {
    refuse(
      'ISOLATION_REQUIRED',
      'no disposable data root is configured — set GUNNARS_DATA_DIR (preferred) or ' +
        'GUNNARS_DB_PATH on the launch call; refusing to start the application',
    );
  }

  const dbPath = trimmed(dbRaw) ? assertPathInsideRoot(dbRaw, root, { key: 'GUNNARS_DB_PATH' }) : null;
  // A profile may live in a sibling disposable temp directory (several accepted
  // harnesses keep `<run>/data` and `<run>/webview2`), but it must still be in
  // the isolated temp tree and never production. The DB is stricter: it belongs
  // under the root the app derives every other path from.
  const profilePath = trimmed(profileRaw)
    ? assertPathInsideRoot(profileRaw, root, {
        key: 'WEBVIEW2_USER_DATA_FOLDER',
        insideRootOrTemp: true,
      })
    : null;

  return { root, dbPath, profilePath, source, sharedTempRoot };
}

/**
 * Build the environment a child process may receive.
 *
 * Isolation variables inherited from `process.env` are ALWAYS stripped; only the
 * caller's explicit `env` may set them, and the result is validated before it is
 * returned. This is what makes "the PowerShell prefix did not take effect" a
 * refusal instead of a production launch.
 */
export function buildVerifiedLaunchEnv(explicitEnv = {}) {
  const inherited = { ...process.env };
  for (const key of ISOLATION_ENV_KEYS) delete inherited[key];

  const env = { ...inherited };
  for (const [key, value] of Object.entries(explicitEnv || {})) {
    if (value === undefined || value === null) continue;
    env[key] = String(value);
  }

  const plan = resolveIsolationPlan(env);
  return { env, plan };
}

/**
 * Create a uniquely named disposable root under the OS temp directory and mark
 * it. Marker-based roots elsewhere are accepted only when this marker is
 * present, so possession of the marker is the positive identification.
 */
export function createDisposableTestRoot(prefix = 'gn_native_') {
  const root = mkdtempSync(join(tempBase(), prefix));
  writeFileSync(join(root, DISPOSABLE_MARKER), `created ${new Date().toISOString()}\n`, 'utf8');
  mkdirSync(join(root, 'database'), { recursive: true });
  return root;
}

/**
 * Remove a root ONLY after it passes the same disposable-root check. Every
 * destructive cleanup in a harness must go through this; a production path can
 * never be a target by accident or by a mistyped variable.
 */
export function removeDisposableTestRoot(root, { purpose = 'cleanup target' } = {}) {
  const resolved = assertDisposableTestRoot(root, { purpose });
  rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  return !existsSync(resolved);
}

/**
 * Spawn the application with a VERIFIED environment. Validation happens before
 * `spawn()`, so a refused launch never creates a process.
 */
export function spawnIsolatedApp({
  appExe,
  args = [],
  env = {},
  stdio = 'ignore',
  windowsHide = true,
  ...spawnOptions
} = {}) {
  if (!trimmed(appExe)) {
    refuse('EXE_MISSING', 'no application executable was provided — refusing to launch');
  }
  const { env: verifiedEnv, plan } = buildVerifiedLaunchEnv(env);
  const child = spawn(appExe, args, {
    ...spawnOptions,
    env: verifiedEnv,
    stdio,
    windowsHide,
  });
  return { child, plan };
}

export { REPO_ROOT as repositoryRoot, isUnderTemp as isUnderDisposableTemp };
