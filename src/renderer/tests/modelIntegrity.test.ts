/**
 * The local main model is verification-gated, and the gate is not vacuous.
 *
 * Model weights are code as far as this app is concerned — llama-server loads
 * them straight into the process — and until now nothing owned the EXPECTED
 * SHA-256 for the supported Qwen3.5 GGUF: `scripts/download-models.ps1` could
 * compare a caller-supplied hash, but the trusted value lived nowhere in the
 * repository. `scripts/models.manifest.json` now carries the publisher's own
 * Hugging Face LFS hashes, and `scripts/verify-model.mjs` is the gate that
 * finds the file the app would load, hashes it, and renames a mismatched file
 * out of the load path.
 *
 * This test drives the REAL CLI (same artifact a user runs), pins the manifest
 * to the publisher values by double entry, and fails if `constants.rs` starts
 * looking for a different supported model than the manifest pins — so swapping
 * the model cannot silently bypass verification.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = process.cwd();
const SCRIPT = join(REPO, 'scripts', 'verify-model.mjs');
const MANIFEST = join(REPO, 'scripts', 'models.manifest.json');

const run = (args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

const workDir = mkdtempSync(join(tmpdir(), 'gn-model-integrity-'));
afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

function makeFixture(name: string, contents: string) {
  const file = join(workDir, name);
  writeFileSync(file, contents);
  const sha256 = createHash('sha256').update(contents).digest('hex');
  return { file, sha256, size: Buffer.byteLength(contents) };
}

function writeManifest(name: string, entry: { modelName: string; size: number; sha256: string }) {
  const path = join(workDir, name);
  writeFileSync(
    path,
    JSON.stringify({
      publisher: 'test-fixture',
      models: [
        {
          name: entry.modelName,
          supported: true,
          preferred: true,
          url: 'https://example.invalid/model.gguf',
          size: entry.size,
          sha256: entry.sha256,
        },
      ],
    }),
  );
  return path;
}

describe('the trusted model manifest', () => {
  interface ManifestEntry {
    name: string;
    supported?: boolean;
    preferred?: boolean;
    url: string;
    size: number;
    sha256: string;
  }
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as {
    publisher: string;
    models: ManifestEntry[];
  };

  it('pins the publisher hash of every supported model', () => {
    expect(manifest.publisher).toBe('unsloth/Qwen3.5-4B-GGUF');
    const supported = manifest.models.filter((m) => m.supported !== false);
    expect(supported.map((m) => m.name).sort()).toEqual([
      'Qwen3.5-4B-Q4_K_M.gguf',
      'Qwen3.5-4B-Q5_K_M.gguf',
    ]);
    for (const m of manifest.models) {
      expect(m.sha256, m.name).toMatch(/^[0-9a-f]{64}$/);
      expect(Number.isInteger(m.size) && m.size > 0, m.name).toBe(true);
      expect(m.url, m.name).toContain(m.name);
    }
  });

  it('carries the exact publisher values, by double entry', () => {
    // Fetched from the publisher's Hugging Face API (LFS object ids are the
    // SHA-256 of the file bytes) and confirmed by hashing the installed file.
    // If the publisher re-releases the file, BOTH copies change deliberately.
    const q4 = manifest.models.find((m) => m.name === 'Qwen3.5-4B-Q4_K_M.gguf');
    expect(q4?.sha256).toBe('00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4');
    expect(q4?.size).toBe(2740937888);

    const q5 = manifest.models.find((m) => m.name === 'Qwen3.5-4B-Q5_K_M.gguf');
    expect(q5?.sha256).toBe('8814232b85594dcd46c50e5b8b29324a7efe9e746edbe8a3d1df3d3fce7aad39');
    expect(q5?.size).toBe(3143656608);
  });

  it('pins the same supported models the application looks for', () => {
    // A model swap in constants.rs must update the manifest (and this test).
    const constants = readFileSync(join(REPO, 'src-tauri', 'src', 'constants.rs'), 'utf8');
    for (const m of manifest.models) {
      expect(constants, `${m.name} must be in constants::default_gguf_model_path`).toContain(m.name);
    }
  });

  it('documents the verification step where the model is installed', () => {
    expect(readFileSync(join(REPO, 'MODELS_README.md'), 'utf8')).toContain('verify-model.mjs');
  });
});

describe('the verifier CLI', () => {
  it('accepts a file that matches the pin', () => {
    const fixture = makeFixture('good.gguf', 'pretend-model-bytes');
    const manifest = writeManifest('ok.json', {
      modelName: fixture.file.split(/[\\/]/).pop()!,
      size: fixture.size,
      sha256: fixture.sha256,
    });
    const result = run(['--file', fixture.file, '--manifest', manifest, '--name', 'good.gguf']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('OK');
    expect(result.stdout).toContain(fixture.sha256);
  });

  it('refuses a mismatch and renames the file out of the load path', () => {
    const fixture = makeFixture('bad.gguf', 'substituted-model-bytes');
    const manifest = writeManifest('bad.json', {
      modelName: 'bad.gguf',
      size: fixture.size,
      sha256: '0'.repeat(64),
    });
    const result = run(['--file', fixture.file, '--manifest', manifest, '--name', 'bad.gguf']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('does not match the trusted hash');
    expect(result.stderr).toContain('0'.repeat(64));
    expect(result.stderr).toContain(fixture.sha256);
    // The load path must not still contain the file.
    expect(existsSync(fixture.file)).toBe(false);
    expect(readdirSync(workDir).some((n) => n.startsWith('bad.gguf.corrupt-'))).toBe(true);
  });

  it('--keep reports without touching the file', () => {
    const fixture = makeFixture('keepme.gguf', 'another-substitution');
    const manifest = writeManifest('keep.json', {
      modelName: 'keepme.gguf',
      size: fixture.size,
      sha256: '1'.repeat(64),
    });
    const result = run(['--file', fixture.file, '--manifest', manifest, '--name', 'keepme.gguf', '--keep']);
    expect(result.status).toBe(1);
    expect(existsSync(fixture.file)).toBe(true);
  });

  it('a missing file is exit 2 with the publisher URL, never a mismatch claim', () => {
    const fixture = makeFixture('present.gguf', 'x');
    const manifest = writeManifest('missing.json', {
      modelName: 'present.gguf',
      size: fixture.size,
      sha256: fixture.sha256,
    });
    const result = run([
      '--file',
      join(workDir, 'not-downloaded.gguf'),
      '--manifest',
      manifest,
      '--name',
      'present.gguf',
    ]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('NOT FOUND');
    expect(result.stderr).toContain('https://example.invalid/model.gguf');
    expect(result.stderr).not.toContain('does not match');
  });

  it('rejects a manifest whose hash is not a real SHA-256', () => {
    const path = join(workDir, 'invalid.json');
    writeFileSync(
      path,
      JSON.stringify({
        publisher: 'test',
        models: [{ name: 'x.gguf', supported: true, url: 'u', size: 1, sha256: 'not-a-hash' }],
      }),
    );
    const result = run(['--list', '--manifest', path]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('64 lowercase hex');
  });
});
