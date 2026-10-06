#!/usr/bin/env node
/**
 * A11 (v3.79.21) — reproduce the certified-installer → installed-executable
 * hash contract deterministically.
 *
 *   node .e2e-tauri/verify-installed-hash.mjs [installerPath] [standaloneExePath]
 *
 * Silently installs the (exact, certified) installer into a disposable temp dir,
 * hashes the executable it produces, hashes the standalone build output, and
 * reports whether the two differ ONLY by Tauri's bundle-type marker
 * (`__TAURI_BUNDLE_TYPE_VAR_UNK` → `_NSS`).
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
  classifyInstalledHash,
} from './lib/installed-hash.mjs';

const CERTIFIED_INSTALLER = '8DC2DA8BA3D3B8140859323467743F9F036B047768793448BA561D2AEF1E688A';
const CERTIFIED_STANDALONE = '3C2B349AE680E0C2006B50B6254F32ADEC7DEBA108038A34F7C95013EFF6D9BC';
const EXPECTED_INSTALLED = '9244B9C2E96DAE3C03F41CC0E2415B1DD25E567DA70D03F40934E26CA0ADB001';

const installer =
  process.argv[2] ||
  'src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.20_x64-setup.exe';
const standalone =
  process.argv[3] ||
  'src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex').toUpperCase();

function main() {
  if (!fs.existsSync(installer)) {
    console.error(`installer not found: ${installer}`);
    process.exit(2);
  }

  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-hash-'));
  execFileSync(installer, ['/S', `/D=${dest}`], { stdio: 'inherit' });

  const installedExe = path.join(dest, 'gunnars-notebook.exe');
  const installed = fs.readFileSync(installedExe);
  const installedHash = sha256(installed);

  const result = {
    installerPath: installer,
    installerHash: sha256(fs.readFileSync(installer)),
    installedHash,
    installedSize: installed.length,
    bundleTypeMarkers: findBundleTypeMarkers(installed),
    classification: classifyInstalledHash({
      installedHash,
      certifiedStandaloneHash: CERTIFIED_STANDALONE,
      expectedInstalledHash: EXPECTED_INSTALLED,
    }),
  };

  if (fs.existsSync(standalone)) {
    const standaloneBuf = fs.readFileSync(standalone);
    result.standaloneHash = sha256(standaloneBuf);
    result.standaloneSize = standaloneBuf.length;
    result.onlyBundleTypeMarkerDiffers = onlyBundleTypeMarkerDiffers(standaloneBuf, installed);
    result.standaloneMarker = findBundleTypeMarkers(standaloneBuf).map((m) => m.token);
  }

  fs.rmSync(dest, { recursive: true, force: true });

  console.log(JSON.stringify(result, null, 2));

  // Two legitimate outcomes:
  //   * the FROZEN v3.79.20 certified installer — its three hashes must match
  //     the recorded contract exactly (historical reproduction); or
  //   * a NEW build (e.g. v3.79.21) — no frozen hashes exist yet, so the
  //     contract that MUST hold is that the installed executable differs from
  //     the standalone build output ONLY by Tauri's bundle-type marker
  //     (same size, only the marker tokens differ). A difference anywhere else
  //     is tampering/a different build and fails.
  const ok =
    result.installerHash === CERTIFIED_INSTALLER
      ? result.classification === 'B' && installedHashOfInstallerMatches(installedHash)
      : result.onlyBundleTypeMarkerDiffers === true &&
        result.installedSize === result.standaloneSize;
  process.exit(ok ? 0 : 1);
}

// The installer must reproduce the EXPECTED INSTALLED hash (not the standalone one).
function installedHashOfInstallerMatches(installedHash) {
  return installedHash === EXPECTED_INSTALLED;
}

main();
