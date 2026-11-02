#!/usr/bin/env node
/**
 * Diagnostic launcher for a NATIVE application instance — the guarded
 * alternative to starting the binary by hand.
 *
 * Usage:
 *   node .e2e-tauri/lib/launch-isolated-app.mjs --data-root <dir> [--exe <path>] [--profile <dir>] [-- <app args>]
 *
 * `--data-root` is REQUIRED and must be positively disposable (under the OS temp
 * directory or carrying the `.gn-e2e-disposable` marker). The production data
 * root, the production WebView2 profile, their ancestors and malformed paths are
 * refused BEFORE a process is created; a failed PowerShell environment prefix
 * therefore becomes a refusal, not a launch into the real user's data.
 *
 * Prefer a root created for the run, e.g.:
 *   node .e2e-tauri/lib/launch-isolated-app.mjs --data-root "$env:TEMP\gn_diag_1"
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NativeLaunchRefused, spawnIsolatedApp } from './test-launch-guard.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_EXE = resolve(
  HERE, '..', '..', 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe',
);

function usage(message) {
  if (message) console.error(`[launch-isolated] ${message}`);
  console.error(
    'usage: node .e2e-tauri/lib/launch-isolated-app.mjs --data-root <dir> ' +
      '[--exe <path>] [--profile <dir>] [-- <app args>]',
  );
  process.exit(2);
}

function parse(argv) {
  const options = { appArgs: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      options.appArgs = argv.slice(i + 1);
      break;
    }
    if (arg === '--data-root' || arg === '--exe' || arg === '--profile') {
      const value = argv[i + 1];
      if (!value) usage(`${arg} needs a value`);
      options[arg === '--data-root' ? 'dataRoot' : arg === '--exe' ? 'appExe' : 'profile'] = value;
      i += 1;
      continue;
    }
    usage(`unknown argument "${arg}"`);
  }
  return options;
}

const options = parse(process.argv.slice(2));
if (!options.dataRoot) usage('--data-root is required');

const appExe = options.appExe ? resolve(options.appExe) : DEFAULT_EXE;
if (!existsSync(appExe)) {
  console.error(`[launch-isolated] executable not found: ${appExe}`);
  process.exit(2);
}

const env = { GUNNARS_DATA_DIR: resolve(options.dataRoot) };
if (options.profile) env.WEBVIEW2_USER_DATA_FOLDER = resolve(options.profile);

try {
  const { child, plan } = spawnIsolatedApp({ appExe, args: options.appArgs, env });
  console.log(`[launch-isolated] launched pid=${child.pid}`);
  console.log(`[launch-isolated] data root: ${plan.root} (from ${plan.source})`);
  console.log(`[launch-isolated] database : ${plan.dbPath ?? join(plan.root, 'database', 'gunnars.db')}`);
  console.log(`[launch-isolated] profile  : ${plan.profilePath ?? join(plan.root, 'webview2')}`);
  child.unref();
  process.exit(0);
} catch (error) {
  if (error instanceof NativeLaunchRefused) {
    console.error(`[launch-isolated] REFUSED (${error.code}): ${error.message}`);
    process.exit(3);
  }
  throw error;
}
