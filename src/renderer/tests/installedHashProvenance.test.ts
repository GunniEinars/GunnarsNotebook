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
  VERIFICATION_TARGETS,
  KNOWN_VERIFICATION_VERSIONS,
  resolveVerificationTarget,
  evaluateVerification,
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
  // Read lazily, inside the tests. `describe.runIf(false)` still RUNS this callback
  // during collection, so an eager read here crashed the whole file on any checkout
  // without a build output (a fresh clone, CI, or after a `cargo clean`).
  const readBuild = (): Buffer => fs.readFileSync(p);

  // The v3.79.20 certified constants are a HISTORICAL record (asserted in the
  // documented-contract block above). A rebuilt artifact is a DIFFERENT build,
  // so the durable invariant here is not "equals the frozen hash" but "is a
  // pre-bundle build output" — the check that the marker contract rests on.
  it('is a pre-bundle build output, distinct from the frozen v3.79.20 artifact', () => {
    const buf = readBuild();
    expect(sha256(buf)).not.toBe(CERTIFIED_STANDALONE);
    expect(findBundleTypeMarkers(buf).at(-1)?.token).toBe('UNK');
  });

  it('carries the UNK bundle-type marker (pre-bundle), not NSS', () => {
    const markers = findBundleTypeMarkers(readBuild());
    expect(markers.at(-1)?.token).toBe('UNK');
  });
});

/**
 * Regression for the 2026-10-06 pre-tag incident. The runner used to DEFAULT to
 * the v3.79.20 installer while the tree built v3.79.21, so a bare run compared
 * the frozen v3.79.20 installer/installed pair against the v3.79.21 build output
 * and still exited 0.
 */
describe('explicit verification target (no silent default)', () => {
  it('refuses a bare invocation instead of defaulting to a frozen version', () => {
    const r = resolveVerificationTarget({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/no verification target/i);
  });

  it('resolves --version 3.79.21 to the deterministic installer path and all three pinned hashes', () => {
    const r = resolveVerificationTarget({ version: '3.79.21' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.version).toBe('3.79.21');
    expect(r.installerPath).toContain('Gunnars Notebook_3.79.21_x64-setup.exe');
    expect(r.spec.installerHash).toBe('011FD1716853D06539B5C9D0B1CF854D220D69ED110EB271181A55567945623E');
    expect(r.spec.standaloneHash).toBe('91A7A982CA5A8DC573148252A714EB43A545DD8654B2FF9D1C9B460979A66D4D');
    expect(r.spec.installedHash).toBe('C7E78BA97274C01D828A57B2E521F2817A4EFE1FF721AB4BD4EDBAE51D6306B7');
  });

  it('derives the version from an explicit installer path and still pins its hashes', () => {
    const r = resolveVerificationTarget({
      installerPath: '/somewhere/nsis/Gunnars Notebook_3.79.21_x64-setup.exe',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.version).toBe('3.79.21');
    expect(r.spec.installedHash).toBe(VERIFICATION_TARGETS['3.79.21'].installedHash);
  });

  it('refuses an unknown version and an unpinned installer path', () => {
    expect(resolveVerificationTarget({ version: '9.99.99' }).ok).toBe(false);
    expect(resolveVerificationTarget({ installerPath: '/x/evil-setup.exe' }).ok).toBe(false);
  });

  it('resolves --version 3.79.22 to the deterministic installer path and all three pinned hashes', () => {
    const r = resolveVerificationTarget({ version: '3.79.22' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.version).toBe('3.79.22');
    expect(r.installerPath).toContain('Gunnars Notebook_3.79.22_x64-setup.exe');
    expect(r.spec.installerHash).toBe('2F8A26DD93CE6809CAFBB0AAFDB1D7171C00E20C5E566BA55491FF7CC34FB84C');
    expect(r.spec.standaloneHash).toBe('E32DBE89DC5905958CB657840699926920996CF2C75C6E1BA3584332C09CF701');
    expect(r.spec.installedHash).toBe('B158B85F6AFC87F1CFF16D757E0F881EBF82CED58D9C4BEFFB47D58FAA8B6FF5');
  });

  it('documents every pinned version with a complete spec and a declared measured/inferred source', () => {
    const versions = Object.keys(VERIFICATION_TARGETS);
    expect(versions.length).toBeGreaterThan(0);
    for (const v of versions) {
      const spec = VERIFICATION_TARGETS[v];
      expect(spec.installerPath, `missing installer path for ${v}`).toContain(
        `Gunnars Notebook_${v}_x64-setup.exe`
      );
      for (const h of [spec.installerHash, spec.standaloneHash, spec.installedHash]) {
        expect(h, `${v} must pin a 64-hex hash`).toMatch(/^[0-9A-F]{64}$/);
      }
      // The measured/inferred distinction the release report rests on is
      // DECLARED, never implied: an inferred installed hash must never be able to
      // masquerade as a measured one by omission.
      expect(['measured', 'inferred'], `${v} must declare installedHashSource`).toContain(
        spec.installedHashSource
      );
    }
    // A pinned patch range is CONTIGUOUS — a version can never be silently
    // skipped when a new release is added to the manifest.
    const patches = versions.map((v) => Number(v.split('.')[2])).sort((a, b) => a - b);
    for (let i = 1; i < patches.length; i++) expect(patches[i]).toBe(patches[i - 1] + 1);
    // KNOWN_VERIFICATION_VERSIONS is DERIVED from the manifest, never a
    // second hand-maintained list that could drift.
    expect([...KNOWN_VERIFICATION_VERSIONS]).toEqual(versions);
  });

  it('never records an INFERRED installed hash as measured', () => {
    // v3.79.24 was pinned by INFERENCE only (the installer was never executed —
    // genuine isolation needs a disposable profile/VM), so it must say so. The
    // historical certified versions were measured by a real install/extract run.
    expect(VERIFICATION_TARGETS['3.79.24'].installedHashSource).toBe('inferred');
    expect(VERIFICATION_TARGETS['3.79.20'].installedHashSource).toBe('measured');
  });
});

describe('a cross-version run cannot pass', () => {
  const target = VERIFICATION_TARGETS['3.79.21'];
  // The operator's EXACT 2026-10-06 output: v3.79.20 installer + v3.79.20
  // installed artifact, diffed against the v3.79.21 standalone build output.
  const operatorRun = {
    expected: target,
    installerHash: '8DC2DA8BA3D3B8140859323467743F9F036B047768793448BA561D2AEF1E688A',
    installedHash: '9244B9C2E96DAE3C03F41CC0E2415B1DD25E567DA70D03F40934E26CA0ADB001',
    installedSize: 27235863,
    standaloneHash: '91A7A982CA5A8DC573148252A714EB43A545DD8654B2FF9D1C9B460979A66D4D',
    standaloneSize: 27372903,
    markerOnlyDiffers: false,
  };

  // The OLD runner's shipped decision, verbatim — included to prove the new
  // regression is non-vacuous: this returned true (exit 0) on the incident run.
  function oldRunnerDecision(r: typeof operatorRun): boolean {
    return r.installerHash === CERTIFIED_INSTALLER
      ? classifyInstalledHash({
          installedHash: r.installedHash,
          certifiedStandaloneHash: CERTIFIED_STANDALONE,
          expectedInstalledHash: EXPECTED_INSTALLED,
        }) === 'B' && r.installedHash === EXPECTED_INSTALLED
      : r.markerOnlyDiffers === true && r.installedSize === r.standaloneSize;
  }

  it('the OLD logic PASSED the cross-version run (non-vacuity anchor)', () => {
    expect(oldRunnerDecision(operatorRun)).toBe(true);
  });

  it('the pinned evaluator FAILS the same cross-version run', () => {
    const v = evaluateVerification(operatorRun);
    expect(v.ok).toBe(false);
    expect(v.checks.find((c) => c.name === 'installer-hash')?.pass).toBe(false);
    expect(v.checks.find((c) => c.name === 'installed-hash')?.pass).toBe(false);
    // The standalone IS the v3.79.21 build output — only the v3.79.20 half is wrong.
    expect(v.checks.find((c) => c.name === 'standalone-hash')?.pass).toBe(true);
    expect(v.checks.find((c) => c.name === 'marker-only-differs')?.pass).toBe(false);
  });

  it('a correct v3.79.21 run passes', () => {
    const v = evaluateVerification({
      expected: target,
      installerHash: '011FD1716853D06539B5C9D0B1CF854D220D69ED110EB271181A55567945623E',
      installedHash: 'C7E78BA97274C01D828A57B2E521F2817A4EFE1FF721AB4BD4EDBAE51D6306B7',
      installedSize: 27372903,
      standaloneHash: '91A7A982CA5A8DC573148252A714EB43A545DD8654B2FF9D1C9B460979A66D4D',
      standaloneSize: 27372903,
      markerOnlyDiffers: true,
    });
    expect(v.ok).toBe(true);
    expect(v.checks.every((c) => c.pass)).toBe(true);
  });

  it('a correct v3.79.20 run still passes (historical target preserved)', () => {
    const v = evaluateVerification({
      expected: VERIFICATION_TARGETS['3.79.20'],
      installerHash: '8DC2DA8BA3D3B8140859323467743F9F036B047768793448BA561D2AEF1E688A',
      installedHash: '9244B9C2E96DAE3C03F41CC0E2415B1DD25E567DA70D03F40934E26CA0ADB001',
      installedSize: 27235863,
      standaloneHash: '3C2B349AE680E0C2006B50B6254F32ADEC7DEBA108038A34F7C95013EFF6D9BC',
      standaloneSize: 27235863,
      markerOnlyDiffers: true,
    });
    expect(v.ok).toBe(true);
  });
});
