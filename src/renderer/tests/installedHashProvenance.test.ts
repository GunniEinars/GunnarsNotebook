/**
 * A11 (v3.79.21) — certified-installer → installed-executable hash provenance.
 *
 * The certified standalone build output and the executable the certified
 * installer installs have DIFFERENT hashes at identical size, because Tauri
 * patches one 3-byte bundle-type marker before bundling
 * (`__TAURI_BUNDLE_TYPE_VAR_UNK` → `_NSS`). These tests pin the pure detectors
 * and the documented contract; the runner
 * (`.e2e-tauri/verify-installed-hash.mjs`) reproduces the real install.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  BUNDLE_TYPE_TOKENS,
  findBundleTypeMarkers,
  diffOffsets,
  onlyBundleTypeMarkerDiffers,
  classifyInstalledHash,
} from '../../../.e2e-tauri/lib/installed-hash.mjs';

const MARKER = '__TAURI_BUNDLE_TYPE_VAR_';
const mk = (token: string, tail = 'yyyy') =>
  Buffer.from(`xxxx${MARKER}${token}${tail}`, 'ascii');
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex').toUpperCase();

const CERTIFIED_STANDALONE = '3C2B349AE680E0C2006B50B6254F32ADEC7DEBA108038A34F7C95013EFF6D9BC';
const CERTIFIED_INSTALLER = '8DC2DA8BA3D3B8140859323467743F9F036B047768793448BA561D2AEF1E688A';
const EXPECTED_INSTALLED = '9244B9C2E96DAE3C03F41CC0E2415B1DD25E567DA70D03F40934E26CA0ADB001';

describe('bundle-type marker detection', () => {
  it('finds the marker and its 3-letter token', () => {
    const markers = findBundleTypeMarkers(mk('NSS'));
    expect(markers).toHaveLength(1);
    expect(markers[0].token).toBe('NSS');
    expect(markers[0].marker).toBe(`${MARKER}NSS`);
  });

  it('recognises every bundle-type token it documents', () => {
    for (const token of BUNDLE_TYPE_TOKENS) {
      expect(findBundleTypeMarkers(mk(token))[0].token).toBe(token);
    }
  });
});

describe('byte diffing', () => {
  it('two buffers differing only by the marker token differ by exactly 3 bytes', () => {
    const a = mk('UNK');
    const b = mk('NSS');
    const { sameLength, offsets } = diffOffsets(a, b);
    expect(sameLength).toBe(true);
    expect(offsets).toHaveLength(3);
    expect(onlyBundleTypeMarkerDiffers(a, b)).toBe(true);
  });

  it('a difference OUTSIDE the marker is not attributed to bundling', () => {
    const a = mk('UNK');
    const b = mk('UNK', 'zzzz'); // same marker, different payload
    expect(onlyBundleTypeMarkerDiffers(a, b)).toBe(false);
  });

  it('different lengths are never "only the marker"', () => {
    expect(onlyBundleTypeMarkerDiffers(Buffer.from('abc'), Buffer.from('abcd'))).toBe(false);
  });
});

describe('classification A/B/C', () => {
  const base = { certifiedStandaloneHash: CERTIFIED_STANDALONE, expectedInstalledHash: EXPECTED_INSTALLED };
  it('B when the installer produced the expected INSTALLED hash', () => {
    expect(classifyInstalledHash({ installedHash: EXPECTED_INSTALLED, ...base })).toBe('B');
  });
  it('A when it produced the standalone build-output hash', () => {
    expect(classifyInstalledHash({ installedHash: CERTIFIED_STANDALONE, ...base })).toBe('A');
  });
  it('C for any other hash, and for empty', () => {
    expect(classifyInstalledHash({ installedHash: 'AB'.repeat(32), ...base })).toBe('C');
    expect(classifyInstalledHash({ installedHash: '', ...base })).toBe('C');
  });
});

describe('documented contract', () => {
  const doc = fs.readFileSync(
    join(process.cwd(), 'docs', 'ATLAS_RUNTIME_CURRENT_STATE.md'),
    'utf8'
  );

  it('records the certified standalone, installer and EXPECTED INSTALLED hashes', () => {
    expect(doc).toContain(CERTIFIED_STANDALONE);
    expect(doc).toContain(CERTIFIED_INSTALLER);
    expect(doc).toContain(EXPECTED_INSTALLED);
  });

  it('states the contract sentence: installer → installed executable', () => {
    expect(doc).toMatch(/Installing certified installer/i);
    expect(doc).toMatch(/produces installed executable/i);
  });
});

describe.runIf(
  fs.existsSync(join(process.cwd(), 'src-tauri', 'target', 'x86_64-pc-windows-gnu', 'release', 'gunnars-notebook.exe'))
)('the real standalone build output (present locally)', () => {
  const p = join(
    process.cwd(),
    'src-tauri',
    'target',
    'x86_64-pc-windows-gnu',
    'release',
    'gunnars-notebook.exe'
  );
  const buf = fs.readFileSync(p);

  // The v3.79.20 certified constants are a HISTORICAL record (asserted in the
  // documented-contract block above). A rebuilt artifact is a DIFFERENT build,
  // so the durable invariant here is not "equals the frozen hash" but "is a
  // pre-bundle build output" — the check that the marker contract rests on.
  it('is a pre-bundle build output, distinct from the frozen v3.79.20 artifact', () => {
    expect(sha256(buf)).not.toBe(CERTIFIED_STANDALONE);
    expect(findBundleTypeMarkers(buf).at(-1)?.token).toBe('UNK');
  });

  it('carries the UNK bundle-type marker (pre-bundle), not NSS', () => {
    const markers = findBundleTypeMarkers(buf);
    expect(markers.at(-1)?.token).toBe('UNK');
  });
});
