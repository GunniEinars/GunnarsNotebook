#!/usr/bin/env node
/**
 * Verify a downloaded local main model against the trusted SHA-256 in
 * scripts/models.manifest.json.
 *
 * Why this exists: model weights are code as far as this app is concerned —
 * llama-server loads them straight into the process. `scripts/download-models.ps1`
 * computes a hash and can compare a caller-supplied one, but nothing owned the
 * EXPECTED value for the supported Qwen3.5 GGUF. Now the manifest does, and this
 * script is the gate: it finds the model the app would actually load (same search
 * order as `constants::default_gguf_model_path()`), hashes it, and on any mismatch
 * RENAMES it out of the way so llama-server cannot load unverified weights.
 *
 * The rename is deliberate and never deletes: a mismatched file at the supported
 * path is either corrupt or substituted, and the app's fallback order then degrades
 * to the next candidate instead of booting on unverified weights.
 *
 * Usage:
 *   node scripts/verify-model.mjs                 verify the model the app would load
 *   node scripts/verify-model.mjs --list          show the pinned manifest
 *   node scripts/verify-model.mjs --file <path>   verify a specific file
 *   node scripts/verify-model.mjs --keep          report a mismatch without renaming
 *
 * Exit codes: 0 verified · 1 mismatch (file quarantined unless --keep) · 2 not found
 */

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, renameSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export function defaultManifestPath() {
  return join(HERE, 'models.manifest.json');
}

export async function loadManifest(manifestPath = defaultManifestPath()) {
  const raw = await readFile(manifestPath, 'utf8');
  const manifest = JSON.parse(raw);
  if (!manifest || !Array.isArray(manifest.models) || manifest.models.length === 0) {
    throw new Error(`manifest has no models: ${manifestPath}`);
  }
  for (const m of manifest.models) {
    if (typeof m.name !== 'string' || !m.name) throw new Error('manifest entry without a name');
    if (typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.sha256)) {
      throw new Error(`${m.name}: sha256 must be 64 lowercase hex characters`);
    }
    if (!Number.isInteger(m.size) || m.size <= 0) {
      throw new Error(`${m.name}: size must be a positive integer byte count`);
    }
  }
  return manifest;
}

export function supportedModels(manifest) {
  return manifest.models.filter((m) => m.supported !== false);
}

/** SHA-256 of a file, streamed — a 2.5 GB model never lands in memory. */
export function sha256File(filePath) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

/**
 * The search order `constants::default_gguf_model_path()` uses, for one name.
 * Kept in sync by hand — if that function's order changes, change this too.
 */
export function searchPathsFor(name, env = process.env) {
  const paths = [];
  if (env.GNN_GGUF_MODEL_PATH) paths.push(env.GNN_GGUF_MODEL_PATH);
  if (env.USERPROFILE) paths.push(join(env.USERPROFILE, 'Llama.cpp', 'models', name));
  if (env.LOCALAPPDATA) paths.push(join(env.LOCALAPPDATA, 'GunnarsNotebook', 'models', name));
  paths.push(join(process.cwd(), 'models', name));
  return paths;
}

/** First existing candidate for the preferred model, then the supported alternates. */
export function resolveModelFile(manifest, env = process.env) {
  const candidates = supportedModels(manifest).sort(
    (a, b) => Number(Boolean(b.preferred)) - Number(Boolean(a.preferred)),
  );
  for (const model of candidates) {
    for (const candidate of searchPathsFor(model.name, env)) {
      if (existsSync(candidate)) return { model, file: candidate };
    }
  }
  return null;
}

/**
 * Verify one file against one manifest entry.
 * Returns { status: 'ok' | 'mismatch' | 'missing', ... }. `quarantine` renames a
 * mismatched file out of the load path; it never deletes anything.
 */
export async function verifyModelFile({ file, expectedSize, expectedSha256, quarantine = true }) {
  if (!file || !existsSync(file)) return { status: 'missing', file };
  const actualSize = statSync(file).size;
  if (expectedSize && actualSize !== expectedSize) {
    return finalizeMismatch({
      file,
      expectedSize,
      expectedSha256,
      actualSize,
      actualSha256: null,
      quarantine,
    });
  }
  const actualSha256 = await sha256File(file);
  if (actualSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
    return finalizeMismatch({
      file,
      expectedSize,
      expectedSha256,
      actualSize,
      actualSha256,
      quarantine,
    });
  }
  return { status: 'ok', file, actualSize, actualSha256 };
}

function finalizeMismatch({ file, expectedSize, expectedSha256, actualSize, actualSha256, quarantine }) {
  let quarantinedTo = null;
  if (quarantine) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    quarantinedTo = `${file}.corrupt-${stamp}`;
    renameSync(file, quarantinedTo);
  }
  return {
    status: 'mismatch',
    file,
    expectedSize,
    expectedSha256,
    actualSize,
    actualSha256,
    quarantinedTo,
  };
}

function parseArgs(argv) {
  const args = { list: false, keep: false, file: null, manifest: null, name: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') args.list = true;
    else if (a === '--keep') args.keep = true;
    else if (a === '--file') args.file = argv[++i] ?? null;
    else if (a === '--manifest') args.manifest = argv[++i] ?? null;
    else if (a === '--name') args.name = argv[++i] ?? null;
    else {
      console.error(`Unknown argument: ${a}`);
      console.error('Usage: node scripts/verify-model.mjs [--list] [--file <path>] [--manifest <path>] [--name <file.gguf>] [--keep]');
      process.exit(2);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const manifest = await loadManifest(args.manifest ?? defaultManifestPath());
  const models = supportedModels(manifest);

  if (args.list) {
    console.log(`Publisher: ${manifest.publisher} (hashes fetched ${manifest._fetched ?? 'unknown'})`);
    for (const m of models) {
      console.log(`  ${m.name}  ${m.size} bytes  ${m.sha256}${m.preferred ? '  [preferred]' : ''}`);
      console.log(`    ${m.url}`);
    }
    process.exit(0);
  }

  let target = null;
  if (args.file) {
    const name = args.name ?? args.file.split(/[\\/]/).pop();
    const model = models.find((m) => m.name === name);
    if (!model) {
      console.error(`No manifest entry named ${name}.`);
      console.error('Run with --list to see the pinned models, or pass --name for a manifest entry.');
      process.exit(2);
    }
    target = { model, file: args.file };
  } else {
    target = resolveModelFile(manifest);
    if (args.name) {
      const model = models.find((m) => m.name === args.name);
      if (!model) {
        console.error(`No manifest entry named ${args.name}.`);
        process.exit(2);
      }
      const found = searchPathsFor(model.name).find((p) => existsSync(p)) ?? null;
      target = { model, file: found };
    }
  }

  if (!target || !target.file) {
    console.error('No supported model file found. Looked for:');
    for (const m of models) {
      console.error(`  ${searchPathsFor(m.name).join('\n  ')}`);
    }
    console.error('');
    console.error('Download the preferred model, then run this script again:');
    console.error(`  ${models.find((m) => m.preferred)?.url ?? models[0].url}`);
    process.exit(2);
  }

  const result = await verifyModelFile({
    file: target.file,
    expectedSize: target.model.size,
    expectedSha256: target.model.sha256,
    quarantine: !args.keep,
  });

  if (result.status === 'missing') {
    console.error(`NOT FOUND  ${target.model.name} does not exist at: ${result.file}`);
    console.error('Download it from:');
    console.error(`  ${target.model.url}`);
    console.error('Then run this script again.');
    process.exit(2);
  }

  if (result.status === 'ok') {
    console.log(`OK  ${target.model.name} verified against scripts/models.manifest.json`);
    console.log(`    file:   ${result.file}`);
    console.log(`    size:   ${result.actualSize}`);
    console.log(`    sha256: ${result.actualSha256}`);
    process.exit(0);
  }

  console.error(`FAIL  ${target.model.name} does not match the trusted hash.`);
  console.error(`      file:     ${result.file}`);
  console.error(`      expected: ${result.expectedSize} bytes  ${result.expectedSha256}`);
  console.error(`      actual:   ${result.actualSize} bytes  ${result.actualSha256 ?? '(not hashed - size mismatch)'}`);
  if (result.quarantinedTo) {
    console.error(`      The file was RENAMED to keep it out of the load path:`);
    console.error(`        ${result.quarantinedTo}`);
    console.error('      Do NOT restore it. Delete it and re-download from the publisher URL.');
  } else {
    console.error('      Not renamed (--keep). Do NOT let the app load this file; delete and re-download.');
  }
  process.exit(1);
}

// Only run the CLI when executed, not when imported by a test.
const invokedDirectly =
  process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`verify-model failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  });
}
