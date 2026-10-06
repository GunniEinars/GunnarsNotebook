#!/usr/bin/env node
/**
 * A11 — reproduce a CERTIFIED installer → installed-executable hash contract.
 *
 *   node .e2e-tauri/verify-installed-hash.mjs --version <3.79.20|3.79.21>
 *   node .e2e-tauri/verify-installed-hash.mjs --installer "<path>_x64-setup.exe"
 *
 * Silently installs the named certified installer into a disposable temp dir,
 * hashes the executable it produces, hashes the standalone build output, and
 * checks the pair against the version's THREE pinned hashes plus the marker-only
 * invariant (installed differs from the build output only by Tauri's bundle-type
 * marker `__TAURI_BUNDLE_TYPE_VAR_UNK` → `_NSS`, at the same size).
 *
 * NO DEFAULT TARGET (added 2026-10-06). This runner used to default to the
 * v3.79.20 installer and certified constants. Run bare during the v3.79.21
 * release it verified the FROZEN v3.79.20 pair (which legitimately matches its
 * own constants) and exited 0, while the standalone it diffed was the v3.79.21
 * build output — a cross-version comparison reported as a pass. The certified
 * version must now be named explicitly; a bare invocation is refused, and an
 * explicit installer path is accepted only when its file name names a known
 * certified version.
 *
 * Read-only with respect to production: installs to a temp dir and removes it.
 */
import { execFileSync } from 'node:child_process';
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
} from './lib/installed-hash.mjs';

const DEFAULT_STANDALONE = 'src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex').toUpperCase();

function usage() {
  return [
    'usage:',
    `  node .e2e-tauri/verify-installed-hash.mjs --version <${KNOWN_VERIFICATION_VERSIONS.join('|')}>`,
    '  node .e2e-tauri/verify-installed-hash.mjs --installer "<path>_x64-setup.exe"',
    'options:',
    '  --version <v>       certified version whose three hashes are pinned (required unless --installer)',
    '  --installer <path>  explicit installer; its file name must name a known certified version',
    '  --standalone <path> override the build-output executable path',
  ].join('\n');
}

function parseArgs(argv) {
  const out = { version: null, installer: null, standalone: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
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

  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-hash-'));
  let installed;
  let installedHash;
  try {
    execFileSync(installer, ['/S', `/D=${dest}`], { stdio: 'inherit' });
    const installedExe = path.join(dest, 'gunnars-notebook.exe');
    installed = fs.readFileSync(installedExe);
    installedHash = sha256(installed);
  } finally {
    fs.rmSync(dest, { recursive: true, force: true });
  }

  const standalone = args.standalone || DEFAULT_STANDALONE;
  const standaloneBuf = fs.existsSync(standalone) ? fs.readFileSync(standalone) : null;
  const installerHash = sha256(fs.readFileSync(installer));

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
    installedHashMeaning:
      'the executable the PINNED installer produces (installed into a temp dir) — NOT the app currently installed on this machine',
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
    console.error(`\nFAILED v${resolved.version} installer→installed contract. Failed checks: ${failed.join(', ')}`);
  }
  process.exit(verdict.ok ? 0 : 1);
}

main();
