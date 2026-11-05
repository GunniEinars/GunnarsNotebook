/**
 * P1-04 - one version identity, five owners.
 *
 * A stale lockfile or a forgotten tauri.conf.json is how a build reports a
 * different version than the source declares. The guard is executed here
 * against the real repository AND against a disposable fixture, so the test
 * proves both the current tree and the failure path.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const REPO = process.cwd();
const SCRIPT = path.join(REPO, 'scripts', 'version-consistency.cjs');

function run(root: string): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
    return { code: 0, out };
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

function writeFixture(root: string, versions: {
  pkg: string;
  lock: string;
  lockRoot: string;
  cargo: string;
  cargoLock: string;
  tauri: string;
}) {
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'gunnars-notebook', version: versions.pkg }, null, 2)
  );
  writeFileSync(
    path.join(root, 'package-lock.json'),
    JSON.stringify(
      {
        name: 'gunnars-notebook',
        version: versions.lock,
        lockfileVersion: 3,
        packages: { '': { name: 'gunnars-notebook', version: versions.lockRoot } },
      },
      null,
      2
    )
  );
  mkdirSync(path.join(root, 'src-tauri'), { recursive: true });
  writeFileSync(
    path.join(root, 'src-tauri', 'Cargo.toml'),
    `[package]\nname = "gunnars-notebook"\nversion = "${versions.cargo}"\n\n[dependencies]\nserde = "1"\n`
  );
  writeFileSync(
    path.join(root, 'src-tauri', 'Cargo.lock'),
    `[[package]]\nname = "gunnars-notebook"\nversion = "${versions.cargoLock}"\n\n[[package]]\nname = "serde"\nversion = "1.0.0"\n`
  );
  writeFileSync(
    path.join(root, 'src-tauri', 'tauri.conf.json'),
    JSON.stringify({ identifier: 'com.gunnar.notebook', productName: 'Gunnars Notebook', version: versions.tauri }, null, 2)
  );
}

describe('P1-04 version consistency guard', () => {
  it('passes on the real repository and reports the declared version', () => {
    const result = run(REPO);
    expect(result.code, result.out).toBe(0);
    const declared = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8')).version as string;
    expect(result.out).toContain(`Version consistency OK: ${declared}`);
    expect(result.out).toContain('src-tauri/tauri.conf.json');
    expect(result.out).toContain('src-tauri/Cargo.lock');
  });

  it('fails when a DECLARED owner (tauri.conf.json) disagrees', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'gn-version-'));
    try {
      writeFixture(root, {
        pkg: '1.2.3',
        lock: '1.2.3',
        lockRoot: '1.2.3',
        cargo: '1.2.3',
        cargoLock: '1.2.3',
        tauri: '1.2.4',
      });
      const result = run(root);
      expect(result.code).toBe(1);
      expect(result.out).toMatch(/declared owners disagree/i);
      expect(result.out).toContain('src-tauri/tauri.conf.json=1.2.4');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails when a DERIVED lockfile is stale', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'gn-version-'));
    try {
      writeFixture(root, {
        pkg: '2.0.0',
        lock: '2.0.0',
        lockRoot: '2.0.0',
        cargo: '2.0.0',
        cargoLock: '1.9.9',
        tauri: '2.0.0',
      });
      const result = run(root);
      expect(result.code).toBe(1);
      expect(result.out).toMatch(/derived 1\.9\.9 does not match declared 2\.0\.0/i);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails on a missing owner', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'gn-version-'));
    try {
      writeFixture(root, {
        pkg: '3.0.0',
        lock: '3.0.0',
        lockRoot: '3.0.0',
        cargo: '3.0.0',
        cargoLock: '3.0.0',
        tauri: '3.0.0',
      });
      writeFileSync(
        path.join(root, 'src-tauri', 'tauri.conf.json'),
        JSON.stringify({ identifier: 'com.gunnar.notebook' }, null, 2)
      );
      const result = run(root);
      expect(result.code).toBe(1);
      expect(result.out).toMatch(/src-tauri\/tauri\.conf\.json: version is missing/i);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
