#!/usr/bin/env node
/**
 * Source-to-artifact provenance recorder and verifier.
 *
 * The P1-04 contract: every new Windows binary must be traceable to a declared
 * source snapshot and version. This script records that identity; it does NOT
 * claim byte-for-byte reproducibility or prove that an OLD artifact came from
 * the commit it names.
 *
 * Record (after a build):
 *   node scripts/release-provenance.mjs record \
 *     --out docs/acceptance-evidence/<dir>/build-provenance.json \
 *     [--exe <path>] [--installer <path>] [--acceptance <path>] \
 *     [--build-command "<cmd>"] [--notes "<text>"]
 *
 * Verify an existing manifest:
 *   node scripts/release-provenance.mjs verify <manifest.json> [--json]
 *
 * A dirty worktree is recorded as dirty. `buildInputsClean` is false when any
 * tracked build input differs from HEAD, so a dirty build can never be
 * presented as a clean commit-derived artifact.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..');
const versionOwners = require('./version-consistency.cjs');

const TARGET = 'x86_64-pc-windows-gnu';
const BUILD_INPUTS = [
  'src',
  'src-tauri',
  'package.json',
  'package-lock.json',
  'scripts',
  'build.ps1',
  'vite.config.ts',
  'vite.config.js',
  'index.html',
  'public',
  'tsconfig.json',
  'tsconfig.node.json',
];

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: REPO,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).replace(/\r?\n$/, '');
}

function git(args) {
  return run('git', args);
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').toUpperCase();
}

function schemaVersion() {
  const text = fs.readFileSync(path.join(REPO, 'src-tauri', 'src', 'database.rs'), 'utf8');
  const matches = [...text.matchAll(/PRAGMA\s+user_version\s*=\s*(\d+)/g)].map((m) => Number(m[1]));
  const advanced = [...text.matchAll(/advance_or_retry\(\s*conn\s*,\s*(\d+)/g)].map((m) => Number(m[1]));
  const all = matches.concat(advanced);
  if (all.length === 0) return null;
  return Math.max(...all);
}

function readWindowsVersion(exe) {
  if (!exe || !fs.existsSync(exe)) return null;
  const script = [
    '$ErrorActionPreference = "Stop";',
    `$v = (Get-Item -LiteralPath '${exe.replace(/'/g, "''")}').VersionInfo;`,
    '$v | Select-Object FileVersion, ProductVersion, FileDescription, ProductName | ConvertTo-Json -Compress',
  ].join(' ');
  try {
    return JSON.parse(run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script]));
  } catch {
    return null;
  }
}

/**
 * Compare the executable's embedded associated icon with the approved
 * `src-tauri/icons/icon.ico`, pixel for pixel at the extracted size.
 * Returns null when the check could not run (the caller records that fact).
 */
function verifyEmbeddedIcon(exe) {
  if (!exe || !fs.existsSync(exe)) return null;
  const ico = path.join(REPO, 'src-tauri', 'icons', 'icon.ico');
  if (!fs.existsSync(ico)) return null;
  const quoted = (value) => `'${value.replace(/'/g, "''")}'`;
  const script = `
    $ErrorActionPreference = "Stop"
    Add-Type -AssemblyName System.Drawing
    $a = [System.Drawing.Icon]::ExtractAssociatedIcon(${quoted(exe)})
    $b = [System.Drawing.Icon]::ExtractAssociatedIcon(${quoted(ico)})
    if ($null -eq $a -or $null -eq $b) { '{"extracted":false}'; exit 0 }
    $ba = $a.ToBitmap(); $bb = $b.ToBitmap()
    $mismatch = 0
    if ($ba.Width -ne $bb.Width -or $ba.Height -ne $bb.Height) {
      $mismatch = -1
    } else {
      for ($x = 0; $x -lt $ba.Width; $x++) {
        for ($y = 0; $y -lt $ba.Height; $y++) {
          if ($ba.GetPixel($x, $y).ToArgb() -ne $bb.GetPixel($x, $y).ToArgb()) { $mismatch++ }
        }
      }
    }
    [pscustomobject]@{
      extracted = $true
      exeWidth = $ba.Width
      exeHeight = $ba.Height
      referenceWidth = $bb.Width
      referenceHeight = $bb.Height
      mismatchPixels = $mismatch
      matched = ($mismatch -eq 0)
    } | ConvertTo-Json -Compress
    $ba.Dispose(); $bb.Dispose(); $a.Dispose(); $b.Dispose()
  `;
  try {
    return JSON.parse(run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script]));
  } catch (error) {
    return { extracted: false, error: error.message.split('\n')[0] };
  }
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) args[key] = true;
    else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function required(manifest, key, problems) {
  if (manifest && manifest[key] !== undefined && manifest[key] !== null) return true;
  problems.push(`missing required field: ${key}`);
  return false;
}

function verifyManifest(manifestPath, asJson) {
  const problems = [];
  const warnings = [];
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    console.error(`Cannot read manifest: ${error.message}`);
    return 1;
  }

  for (const key of [
    'manifestVersion',
    'generatedAt',
    'application',
    'source',
    'toolchain',
    'build',
    'artifact',
    'schemaVersion',
    'acceptanceEvidence',
    'knownExclusions',
  ]) required(manifest, key, problems);

  if (manifest.application) {
    required(manifest.application, 'version', problems);
    required(manifest.application, 'identifier', problems);
  }
  if (manifest.source) {
    for (const key of ['branch', 'head', 'tree', 'worktreeClean', 'buildInputsClean', 'dirtyPaths']) {
      required(manifest.source, key, problems);
    }
  }
  if (manifest.artifact) {
    for (const key of ['path', 'bytes', 'sha256']) required(manifest.artifact, key, problems);
  }

  // The recorded application version must still be an owner in this tree.
  try {
    const owners = versionOwners.readOwners(REPO);
    const result = versionOwners.validate(owners);
    if (!result.ok) problems.push(`current version owners disagree: ${result.problems.join('; ')}`);
    if (manifest.application?.version && result.version && manifest.application.version !== result.version) {
      warnings.push(
        `manifest version ${manifest.application.version} differs from current declared version ${result.version} (historical snapshot)`
      );
    }
  } catch (error) {
    problems.push(`cannot read current version owners: ${error.message}`);
  }

  // Artifact integrity is checked only when the artifact is present locally.
  if (manifest.artifact?.path) {
    const artifactPath = path.isAbsolute(manifest.artifact.path)
      ? manifest.artifact.path
      : path.join(REPO, manifest.artifact.path);
    if (fs.existsSync(artifactPath)) {
      const bytes = fs.statSync(artifactPath).size;
      const sha = sha256File(artifactPath);
      if (manifest.artifact.bytes !== bytes) problems.push(`artifact bytes changed: ${manifest.artifact.bytes} -> ${bytes}`);
      if (String(manifest.artifact.sha256).toUpperCase() !== sha) {
        problems.push(`artifact SHA-256 changed: ${manifest.artifact.sha256} -> ${sha}`);
      }
    } else {
      warnings.push(`artifact not present at ${manifest.artifact.path}; hash not re-checked`);
    }
  }

  if (manifest.installer?.path) {
    const installerPath = path.isAbsolute(manifest.installer.path)
      ? manifest.installer.path
      : path.join(REPO, manifest.installer.path);
    if (fs.existsSync(installerPath)) {
      const sha = sha256File(installerPath);
      if (String(manifest.installer.sha256).toUpperCase() !== sha) {
        problems.push(`installer SHA-256 changed: ${manifest.installer.sha256} -> ${sha}`);
      }
    } else {
      warnings.push('installer recorded but not present; hash not re-checked');
    }
  }

  // Source drift is reported, not treated as an integrity failure: the manifest
  // describes the snapshot the artifact was built from.
  let currentHead = null;
  let currentTree = null;
  try {
    currentHead = git(['rev-parse', 'HEAD']);
    currentTree = git(['rev-parse', 'HEAD^{tree}']);
  } catch {
    warnings.push('cannot read current git HEAD/tree');
  }
  const sourceDrift = !!(manifest.source && (manifest.source.head !== currentHead || manifest.source.tree !== currentTree));
  if (sourceDrift) {
    warnings.push(
      `source has moved since this manifest: recorded ${manifest.source.head}/${manifest.source.tree}, current ${currentHead}/${currentTree}`
    );
  }

  const result = { ok: problems.length === 0, problems, warnings, sourceDrift, manifest };
  if (asJson) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(result.ok ? 'Provenance manifest OK' : 'Provenance manifest FAILED');
    for (const problem of problems) console.log(`  ERROR ${problem}`);
    for (const warning of warnings) console.log(`  WARN  ${warning}`);
    console.log(`  source drift: ${sourceDrift}`);
  }
  return result.ok ? 0 : 1;
}

function record(args) {
  const out = args.out;
  if (!out || out === true) {
    console.error('record requires --out <manifest.json>');
    return 1;
  }

  const owners = versionOwners.readOwners(REPO);
  const versionResult = versionOwners.validate(owners);
  if (!versionResult.ok) {
    console.error('Refusing to record provenance: version owners disagree.');
    for (const problem of versionResult.problems) console.error(`  - ${problem}`);
    return 1;
  }

  const status = git(['status', '--porcelain=v1']).split(/\r?\n/).filter(Boolean);
  const dirtyPaths = status.map((line) => line.slice(3).trim());
  const statusForBuildInputs = git(['status', '--porcelain=v1', '--', ...BUILD_INPUTS])
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.slice(3).trim());

  let rustc = null;
  let cargo = null;
  let node = process.version;
  try {
    rustc = run('rustc', ['-V']);
    cargo = run('cargo', ['-V']);
  } catch {
    // recorded as null; the caller sees that it was not available
  }

  const exe = args.exe && args.exe !== true
    ? path.resolve(REPO, args.exe)
    : path.join(REPO, 'src-tauri', 'target', TARGET, 'release', 'gunnars-notebook.exe');
  const installer = args.installer && args.installer !== true ? path.resolve(REPO, args.installer) : null;
  // A recorded installer IS the evidence that this build was packaged. The
  // manifest must say so, or it contradicts the artifact it names.
  const bundled = !!installer;

  const artifact = fs.existsSync(exe)
    ? {
        path: path.relative(REPO, exe).split(path.sep).join('/'),
        bytes: fs.statSync(exe).size,
        sha256: sha256File(exe),
        windowsVersion: readWindowsVersion(exe),
        icon: verifyEmbeddedIcon(exe),
      }
    : null;

  const manifest = {
    manifestVersion: 1,
    generatedAt: new Date().toISOString(),
    application: {
      name: 'Gunnars Notebook',
      identifier: 'com.gunnar.notebook',
      version: versionResult.version,
    },
    versionOwners: owners.map(({ id, kind, version: value }) => ({ id, kind, version: value })),
    source: {
      branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
      head: git(['rev-parse', 'HEAD']),
      tree: git(['rev-parse', 'HEAD^{tree}']),
      worktreeClean: dirtyPaths.length === 0,
      buildInputsClean: statusForBuildInputs.length === 0,
      dirtyPaths,
      buildInputDirtyPaths: statusForBuildInputs,
      notes:
        args.notes && args.notes !== true
          ? String(args.notes)
          : 'Recorded from the working tree. A dirty worktree is not a clean commit-derived artifact.',
    },
    toolchain: {
      node,
      rustc,
      cargo,
      target: TARGET,
      platform: process.platform,
      arch: process.arch,
    },
    build: {
      command:
        args['build-command'] && args['build-command'] !== true
          ? String(args['build-command'])
          : `npx --no-install tauri build --no-bundle --target ${TARGET}`,
      configuration: bundled
        ? 'release, bundled (NSIS)'
        : 'release, unbundled (no NSIS package)',
      bundle: bundled ? 'nsis' : 'none',
      packaged: bundled,
    },
    artifact,
    installer: installer
      ? { path: path.relative(REPO, installer).split(path.sep).join('/'), bytes: fs.statSync(installer).size, sha256: sha256File(installer) }
      : null,
    schemaVersion: schemaVersion(),
    branding: {
      iconIco: 'src-tauri/icons/icon.ico',
      iconIcoSha256: fs.existsSync(path.join(REPO, 'src-tauri', 'icons', 'icon.ico'))
        ? sha256File(path.join(REPO, 'src-tauri', 'icons', 'icon.ico'))
        : null,
      master: 'src-tauri/icons/source/one-atlas-logo-master.png',
      masterSha256: fs.existsSync(path.join(REPO, 'src-tauri', 'icons', 'source', 'one-atlas-logo-master.png'))
        ? sha256File(path.join(REPO, 'src-tauri', 'icons', 'source', 'one-atlas-logo-master.png'))
        : null,
    },
    acceptanceEvidence: args.acceptance && args.acceptance !== true ? [String(args.acceptance)] : [],
    knownExclusions: [
      ...(bundled ? [] : ['NSIS installer not built by this record']),
      'No byte-for-byte reproducibility is claimed',
      'Untracked and unrelated dirty documentation paths are recorded, not silently excluded',
    ],
    packaging: {
      tauriConfig: 'src-tauri/tauri.conf.json',
      targets: ['nsis'],
      installMode: 'currentUser',
      webviewInstallMode: 'downloadBootstrapper',
      installerIcon: 'icons/icon.ico',
    },
  };

  fs.mkdirSync(path.dirname(path.resolve(REPO, out)), { recursive: true });
  fs.writeFileSync(path.resolve(REPO, out), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`Provenance recorded: ${out}`);
  console.log(`  version: ${manifest.application.version}`);
  console.log(`  source:  ${manifest.source.branch} ${manifest.source.head} (tree ${manifest.source.tree})`);
  console.log(`  dirty:   ${manifest.source.worktreeClean ? 'no' : 'yes'}; build inputs clean: ${manifest.source.buildInputsClean}`);
  if (artifact) console.log(`  artifact: ${artifact.path} ${artifact.bytes} bytes ${artifact.sha256}`);
  console.log(`  icon:    ${artifact?.icon?.matched === true ? 'matches approved icon.ico' : 'NOT VERIFIED'}`);
  return 0;
}

const args = parseArgs(process.argv.slice(2));
const mode = args._[0];
let exitCode;
if (mode === 'record') exitCode = record(args);
else if (mode === 'verify') exitCode = verifyManifest(args._[1], !!args.json);
else {
  console.error('Usage: release-provenance.mjs record --out <file> [--exe <path>] | verify <file> [--json]');
  exitCode = 2;
}
process.exitCode = exitCode;
