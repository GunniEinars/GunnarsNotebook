#!/usr/bin/env node
/**
 * ONE version identity, five owners.
 *
 * `package.json` is the declared product version. `src-tauri/tauri.conf.json`
 * is the version Tauri stamps onto the Windows executable and the NSIS
 * package. `src-tauri/Cargo.toml` is the Rust crate version. The two lockfiles
 * are DERIVED and must follow, but a stale lockfile is exactly how a build
 * silently reports a different identity than the source declares.
 *
 * This script is the ONE guard. It is wired into `build.ps1` (before the
 * build) and into the renderer test suite. It reads files; it never writes.
 *
 * Usage:
 *   node scripts/version-consistency.cjs [--root <dir>] [--json]
 *
 * Exit code 0 = every owner agrees. Exit code 1 = a mismatch or unreadable
 * owner (the message names the file and value).
 */

const fs = require('node:fs');
const path = require('node:path');

const PRODUCT = 'gunnars-notebook';
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readCargoPackageVersion(text) {
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    const header = /^\[([^\]]+)\]$/.exec(trimmed);
    if (header) {
      section = header[1].trim();
      continue;
    }
    if (section !== 'package') continue;
    const match = /^version\s*=\s*"([^"]+)"/.exec(trimmed);
    if (match) return match[1];
  }
  return null;
}

function readCargoLockVersion(text) {
  for (const block of text.split(/\[\[package\]\]/)) {
    if (!/^\s*name\s*=\s*"gunnars-notebook"\s*$/m.test(block)) continue;
    const match = /^\s*version\s*=\s*"([^"]+)"\s*$/m.exec(block);
    if (match) return match[1];
  }
  return null;
}

/**
 * Read every owner. The order is the order a build consumes them.
 * `kind` distinguishes a declared source from a generated follower.
 */
function readOwners(root = process.cwd()) {
  const owners = [];

  const pkgPath = path.join(root, 'package.json');
  const pkg = readJson(pkgPath);
  owners.push({ id: 'package.json', kind: 'declared', file: pkgPath, version: pkg.version ?? null });

  const lockPath = path.join(root, 'package-lock.json');
  const lock = readJson(lockPath);
  owners.push({
    id: 'package-lock.json#version',
    kind: 'derived',
    file: lockPath,
    version: lock.version ?? null,
  });
  owners.push({
    id: 'package-lock.json#packages[""].version',
    kind: 'derived',
    file: lockPath,
    version: lock.packages && lock.packages[''] ? lock.packages[''].version ?? null : null,
  });

  const cargoPath = path.join(root, 'src-tauri', 'Cargo.toml');
  owners.push({
    id: 'src-tauri/Cargo.toml [package]',
    kind: 'declared',
    file: cargoPath,
    version: readCargoPackageVersion(fs.readFileSync(cargoPath, 'utf8')),
  });

  const cargoLockPath = path.join(root, 'src-tauri', 'Cargo.lock');
  owners.push({
    id: 'src-tauri/Cargo.lock gunnars-notebook',
    kind: 'derived',
    file: cargoLockPath,
    version: readCargoLockVersion(fs.readFileSync(cargoLockPath, 'utf8')),
  });

  const tauriPath = path.join(root, 'src-tauri', 'tauri.conf.json');
  const tauri = readJson(tauriPath);
  owners.push({ id: 'src-tauri/tauri.conf.json', kind: 'declared', file: tauriPath, version: tauri.version ?? null });

  return owners;
}

function validate(owners) {
  const problems = [];

  for (const owner of owners) {
    if (!owner.version) {
      problems.push(`${owner.id}: version is missing`);
    } else if (!VERSION_PATTERN.test(owner.version)) {
      problems.push(`${owner.id}: "${owner.version}" is not a supported semver version`);
    }
  }

  const declared = owners.filter((o) => o.kind === 'declared' && o.version);
  const distinct = [...new Set(declared.map((o) => o.version))];
  if (distinct.length > 1) {
    problems.push(
      `declared owners disagree: ${declared.map((o) => `${o.id}=${o.version}`).join(', ')}`
    );
  }

  const expected = distinct.length === 1 ? distinct[0] : null;
  if (expected) {
    for (const owner of owners.filter((o) => o.kind === 'derived')) {
      if (owner.version && owner.version !== expected) {
        problems.push(`${owner.id}: derived ${owner.version} does not match declared ${expected}`);
      }
    }
  }

  return { ok: problems.length === 0, version: expected, problems };
}

function formatReport(owners, result) {
  const lines = ['Version owners:'];
  for (const owner of owners) {
    lines.push(`  ${owner.kind.padEnd(8)} ${owner.id} = ${owner.version ?? '<missing>'}`);
  }
  if (result.ok) {
    lines.push(`Version consistency OK: ${result.version}`);
  } else {
    lines.push('Version consistency FAILED:');
    for (const problem of result.problems) lines.push(`  - ${problem}`);
  }
  return lines.join('\n');
}

function main(argv) {
  let root = process.cwd();
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root') root = path.resolve(argv[i + 1]);
    else if (argv[i] === '--json') json = true;
  }

  let owners;
  try {
    owners = readOwners(root);
  } catch (error) {
    console.error(`Version consistency could not read an owner: ${error.message}`);
    return 1;
  }

  const result = validate(owners);
  if (json) console.log(JSON.stringify({ ...result, owners: owners.map(({ id, kind, version }) => ({ id, kind, version })) }, null, 2));
  else console.log(formatReport(owners, result));
  return result.ok ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = {
  PRODUCT,
  VERSION_PATTERN,
  readOwners,
  validate,
  readCargoPackageVersion,
  readCargoLockVersion,
};
