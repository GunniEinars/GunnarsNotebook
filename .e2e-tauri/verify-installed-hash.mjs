#!/usr/bin/env node
/**
 * A11 — reproduce a CERTIFIED installer -> installed-executable hash contract.
 *
 *   node .e2e-tauri/verify-installed-hash.mjs --version <3.79.20|3.79.21|3.79.22|3.79.23>
 *   node .e2e-tauri/verify-installed-hash.mjs --installer "<path>_x64-setup.exe"
 *   node .e2e-tauri/verify-installed-hash.mjs --version <v> --install   (ISOLATED profile only)
 *
 * SAFETY CORRECTION (2026-10-12)
 * ------------------------------
 * This runner NO LONGER executes the installer by default, and it no longer
 * claims that installing into a temporary directory is isolated.
 *
 * A temporary `--installer-dir` (/D=) chooses where the FILES land; it does NOT
 * isolate the REGISTRATION side effects. An NSIS installer still writes the HKCU
 * uninstall registration for the CURRENT user and (re)creates the Start Menu and
 * Desktop shortcuts, replacing any existing installation's shortcuts — and
 * deleting the temp dir afterwards leaves dangling registry values pointing at a
 * path that no longer exists.
 *
 * The routine run therefore verifies WITHOUT installing:
 *
 *   1. EXTRACT — unpack the NSIS package with an NSIS-aware archiver (7-Zip) and
 *                hash the real executable it contains (VERIFIED package
 *                contents, the installer is never executed).
 *   2. INFER   — derive the installed bytes by applying the deterministic
 *                bundle-type marker patch to the standalone build output
 *                (INFERRED, NOT verified package contents — reported as such).
 *
 * Executing the installer requires `--install` AND a genuinely isolated Windows
 * user/VM profile (`GNN_ISOLATED_INSTALL_PROFILE=1` with the production profile
 * markers absent). Otherwise the run reports BLOCKED and executes nothing.
 *
 * This runner never mutates the registry, never replaces shortcuts, and never
 * deletes production application files; it only removes temp directories it
 * created itself, under the OS temp root.
 *
 * NO DEFAULT TARGET (added 2026-10-06). A bare invocation is refused; a named
 * version (or an installer path that names one) is required, so a cross-version
 * comparison can never be reported as a pass.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  findBundleTypeMarkers,
  onlyBundleTypeMarkerDiffers,
  resolveVerificationTarget,
  evaluateVerification,
  KNOWN_VERIFICATION_VERSIONS,
  BUNDLE_TYPE_UNKNOWN_TOKEN,
  PRODUCTION_DATA_IDENTIFIER,
  PRODUCTION_INSTALL_DIR_SEGMENTS,
  productionProfilePresent,
  decideInstallIsolation,
  planVerification,
  VERIFICATION_MODES,
  INSTALLED_CONTENTS_SOURCE,
  classifyInstalledContents,
  inferInstalledFromStandalone,
  isOwnTempDir,
  TEMP_DIR_PREFIX,
} from './lib/installed-hash.mjs';

const DEFAULT_STANDALONE = 'src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe';
const INSTALLED_EXE_NAME = 'gunnars-notebook.exe';
const TEMP_PREFIX = TEMP_DIR_PREFIX;

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex').toUpperCase();

function usage() {
  return [
    'usage (non-installing by default):',
    `  node .e2e-tauri/verify-installed-hash.mjs --version <${KNOWN_VERIFICATION_VERSIONS.join('|')}>`,
    '  node .e2e-tauri/verify-installed-hash.mjs --installer "<path>_x64-setup.exe"',
    '  node .e2e-tauri/verify-installed-hash.mjs --version <v> --install   # isolated profile ONLY',
    'options:',
    '  --version <v>       certified version whose three hashes are pinned (required unless --installer)',
    '  --installer <path>  explicit installer; its file name must name a known certified version',
    '  --standalone <path> override the build-output executable path',
    '  --install           execute the installer (requires a genuinely isolated Windows user/VM)',
  ].join('\n');
}

function parseArgs(argv) {
  const out = { version: null, installer: null, standalone: null, install: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--install') out.install = true;
    else if (a === '--version') out.version = argv[++i];
    else if (a.startsWith('--version=')) out.version = a.slice('--version='.length);
    else if (a === '--installer') out.installer = argv[++i];
    else if (a.startsWith('--installer=')) out.installer = a.slice('--installer='.length);
    else if (a === '--standalone') out.standalone = argv[++i];
    else if (a.startsWith('--standalone=')) out.standalone = a.slice('--standalone='.length);
    else if (!out.installer) out.installer = a;
    else if (!out.standalone) out.standalone = a;
    else throw new Error(`unexpected argument: ${a}`);
  }
  return out;
}

/** Recursively find the first file named `name` under `dir`. */
function findFileRecursive(dir, name) {
  let items;
  try {
    items = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const item of items) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      const nested = findFileRecursive(full, name);
      if (nested) return nested;
    } else if (item.isFile() && item.name.toLowerCase() === name.toLowerCase()) {
      return full;
    }
  }
  return null;
}

/** Remove a temp directory, but ONLY one we created under the OS temp root. */
function safeRemoveTemp(dir) {
  if (!isOwnTempDir(dir)) {
    return; // never touch anything we did not create under the temp root
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}

/** Locate an NSIS-aware archiver, if one is installed. Read-only probe. */
function findNsisExtractor() {
  const candidates = [
    process.env.GNN_NSIS_EXTRACTOR,
    '7z',
    '7za',
    '7zr',
    'C:/Program Files/7-Zip/7z.exe',
    'C:/Program Files (x86)/7-Zip/7z.exe',
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      const r = spawnSync(c, ['i'], { stdio: 'ignore', windowsHide: true });
      if (!r.error && r.status === 0) return c;
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

/** Extract the package (never execute it) and read the executable it contains. */
function extractInstalledExe({ extractor, installer }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${TEMP_PREFIX}extract-`));
  try {
    execFileSync(extractor, ['x', '-y', `-o${dir}`, installer], { stdio: 'ignore', windowsHide: true });
    const exe = findFileRecursive(dir, INSTALLED_EXE_NAME);
    if (!exe) return { ok: false, reason: 'extracted package contained no executable' };
    return { ok: true, buf: fs.readFileSync(exe), source: INSTALLED_CONTENTS_SOURCE.EXTRACTED };
  } catch (e) {
    return { ok: false, reason: `extraction failed: ${String((e && e.message) || e)}` };
  } finally {
    safeRemoveTemp(dir);
  }
}

/**
 * Execute the installer. Only reached when `--install` was requested AND
 * isolation was positively established (see `decideInstallIsolation`).
 */
function installIntoIsolatedProfile({ installer }) {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), `${TEMP_PREFIX}install-`));
  try {
    execFileSync(installer, ['/S', `/D=${dest}`], { stdio: 'inherit' });
    const exe = findFileRecursive(dest, INSTALLED_EXE_NAME);
    if (!exe) return { ok: false, reason: 'isolated install produced no executable' };
    return { ok: true, buf: fs.readFileSync(exe), source: INSTALLED_CONTENTS_SOURCE.INSTALLED };
  } catch (e) {
    return { ok: false, reason: `isolated install failed: ${String((e && e.message) || e)}` };
  } finally {
    safeRemoveTemp(dest);
  }
}

function emitAndExit(result, exitCode) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(exitCode);
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(String((e && e.message) || e));
    console.error(usage());
    process.exit(2);
  }

  if (args.help) {
    console.log(usage());
    process.exit(0);
  }

  const resolved = resolveVerificationTarget({ version: args.version, installerPath: args.installer });
  if (!resolved.ok) {
    console.error(`refusing to verify: ${resolved.error}`);
    console.error(usage());
    process.exit(2);
  }

  const installer = resolved.installerPath;
  if (!fs.existsSync(installer)) {
    console.error(`installer not found: ${installer}`);
    process.exit(2);
  }

  const installerHash = sha256(fs.readFileSync(installer));

  const standalone = args.standalone || DEFAULT_STANDALONE;
  const standaloneBuf = fs.existsSync(standalone) ? fs.readFileSync(standalone) : null;
  const standaloneMarkers = standaloneBuf ? findBundleTypeMarkers(standaloneBuf) : [];
  const standaloneHasUnkMarker = standaloneMarkers.some((m) => m.token === BUNDLE_TYPE_UNKNOWN_TOKEN);

  const productionMarkers = [
    process.env.APPDATA ? `${process.env.APPDATA}/${PRODUCTION_DATA_IDENTIFIER}` : null,
    process.env.LOCALAPPDATA
      ? `${process.env.LOCALAPPDATA}/${PRODUCTION_INSTALL_DIR_SEGMENTS.join('/')}`
      : null,
  ].filter(Boolean);
  const profilePresent = productionProfilePresent({
    appData: process.env.APPDATA || '',
    localAppData: process.env.LOCALAPPDATA || '',
    exists: (p) => fs.existsSync(p),
  });
  const isolation = decideInstallIsolation({ env: process.env, productionProfilePresent: profilePresent });

  const extractor = findNsisExtractor();
  const plan = planVerification({
    installRequested: args.install,
    isolatedInstall: isolation.ok,
    extractorAvailable: Boolean(extractor),
    standaloneAvailable: Boolean(standaloneBuf),
    standaloneHasUnkMarker,
  });

  const blockedResult = (reason) => ({
    targetVersion: resolved.version,
    installerPath: installer,
    installerHash,
    blocked: true,
    reason,
    installRequested: args.install,
    isolation: { ok: isolation.ok, reason: isolation.reason },
    productionProfilePresent: profilePresent,
    productionProfileMarkers: productionMarkers,
    extractorAvailable: Boolean(extractor),
    standaloneAvailable: Boolean(standaloneBuf),
    standaloneHasUnkMarker,
    note:
      'BLOCKED — nothing was installed, no registry key or shortcut was touched, no ' +
      'production file was read or deleted. Provide an NSIS extractor (7-Zip) or the ' +
      'standalone build output, or run --install inside a genuinely isolated Windows user/VM.',
  });

  if (
    plan.mode === VERIFICATION_MODES.BLOCKED_INSTALL_NOT_ISOLATED ||
    plan.mode === VERIFICATION_MODES.BLOCKED_NO_METHOD
  ) {
    emitAndExit(blockedResult(plan.reason), 3);
  }

  let observed = null;
  if (plan.mode === VERIFICATION_MODES.EXTRACT) {
    observed = extractInstalledExe({ extractor, installer });
    if (!observed.ok && standaloneBuf && standaloneHasUnkMarker) {
      // Extraction failed at runtime — fall back to the inferring method.
      observed = null;
    }
  } else if (plan.mode === VERIFICATION_MODES.INSTALL_ISOLATED) {
    observed = installIntoIsolatedProfile({ installer });
  }

  if (!observed || !observed.ok) {
    if (standaloneBuf && standaloneHasUnkMarker) {
      const inferred = inferInstalledFromStandalone(standaloneBuf);
      if (inferred) {
        observed = { ok: true, buf: inferred, source: INSTALLED_CONTENTS_SOURCE.INFERRED };
      }
    }
  }

  if (!observed || !observed.ok) {
    emitAndExit(blockedResult((observed && observed.reason) || plan.reason || 'no verification method produced bytes'), 3);
  }

  const installed = observed.buf;
  const installedHash = sha256(installed);
  const contents = classifyInstalledContents(observed.source);

  const installedHashMeaning = {
    [INSTALLED_CONTENTS_SOURCE.EXTRACTED]:
      'the executable EXTRACTED from the pinned installer package (the installer was NOT executed)',
    [INSTALLED_CONTENTS_SOURCE.INSTALLED]:
      'the executable the pinned installer produced in an ISOLATED profile',
    [INSTALLED_CONTENTS_SOURCE.INFERRED]:
      'the installed bytes INFERRED from the standalone build output — NOT verified package contents',
  }[observed.source];

  const verdict = evaluateVerification({
    expected: resolved.spec,
    installerHash,
    installedHash,
    installedSize: installed.length,
    standaloneHash: standaloneBuf ? sha256(standaloneBuf) : '',
    standaloneSize: standaloneBuf ? standaloneBuf.length : -1,
    markerOnlyDiffers: standaloneBuf ? onlyBundleTypeMarkerDiffers(standaloneBuf, installed) : false,
  });

  const result = {
    targetVersion: resolved.version,
    installerPath: installer,
    installerHash,
    installedHash,
    installedSize: installed.length,
    installedContentsSource: observed.source,
    contentsVerified: contents.contentsVerified,
    contentsLabel: contents.label,
    installedHashMeaning,
    bundleTypeMarkers: findBundleTypeMarkers(installed),
    standalonePath: standalone,
    standaloneHash: standaloneBuf ? sha256(standaloneBuf) : null,
    standaloneSize: standaloneBuf ? standaloneBuf.length : null,
    onlyBundleTypeMarkerDiffers: standaloneBuf ? onlyBundleTypeMarkerDiffers(standaloneBuf, installed) : null,
    standaloneMarker: standaloneBuf ? findBundleTypeMarkers(standaloneBuf).map((m) => m.token) : null,
    classification: verdict.classification,
    checks: verdict.checks,
    ok: verdict.ok,
  };

  console.log(JSON.stringify(result, null, 2));

  if (!verdict.ok) {
    const failed = verdict.checks.filter((c) => !c.pass).map((c) => c.name);
    console.error(`\nFAILED v${resolved.version} installer->installed contract. Failed checks: ${failed.join(', ')}`);
  }
  if (!contents.contentsVerified && verdict.ok) {
    console.error(
      '\nNOTE: the installed bytes were INFERRED from the standalone build output ' +
        '(marker-only patch), not obtained from the package. Provide an NSIS extractor (7-Zip) ' +
        'for verified package contents.'
    );
  }
  process.exit(verdict.ok ? 0 : 1);
}

main();
