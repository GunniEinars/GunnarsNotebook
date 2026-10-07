/**
 * A11 (v3.79.21) — certified-installer → installed-executable provenance.
 *
 * WHY THIS EXISTS
 * ---------------
 * The v3.79.20 certification recorded two hashes: the standalone build output
 * (`target/<triple>/release/gunnars-notebook.exe`) and the NSIS installer. The
 * INSTALLED executable has a THIRD hash, different from the standalone build
 * output at identical size. That is not tampering and not a different build:
 * Tauri's CLI patches a single 3-byte compile-time bundle-type marker in the
 * binary before bundling —
 *
 *   __TAURI_BUNDLE_TYPE_VAR_UNK   (the un-bundled build output)
 *   __TAURI_BUNDLE_TYPE_VAR_NSS   (the copy the NSIS installer embeds)
 *
 * (see tauri-utils `platform.rs`: `static mut __TAURI_BUNDLE_TYPE: &str =
 * "__TAURI_BUNDLE_TYPE_VAR_UNK"`). Same length, in-place: exactly three bytes
 * differ, at one offset in `.rdata`. `installer /S /D=<dir>` reproduces it
 * deterministically.
 *
 * This module is the pure, testable half: locate the marker tokens in a binary,
 * diff two binaries, and classify the installed hash against the certified pair.
 * The runner (`verify-installed-hash.mjs`) does the real install + hash.
 */

export const BUNDLE_TYPE_TOKENS = ['DEB', 'RPM', 'APP', 'MSI', 'NSS'];
export const BUNDLE_TYPE_UNKNOWN_TOKEN = 'UNK';
const MARKER = '__TAURI_BUNDLE_TYPE_VAR_';

/** All bundle-type markers in a buffer: `{ offset, token, marker }`. */
export function findBundleTypeMarkers(buf) {
  const out = [];
  const needle = Buffer.from(MARKER, 'ascii');
  let from = 0;
  for (;;) {
    const at = buf.indexOf(needle, from);
    if (at < 0) break;
    const tokenOffset = at + needle.length;
    const token = buf.subarray(tokenOffset, tokenOffset + 3).toString('ascii');
    out.push({ offset: at, token, marker: MARKER + token });
    from = at + 1;
  }
  return out;
}

/** Offsets at which two equal-length buffers differ. */
export function diffOffsets(a, b) {
  if (a.length !== b.length) {
    return { sameLength: false, offsets: [] };
  }
  const offsets = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) offsets.push(i);
  return { sameLength: true, offsets };
}

/** True when the only differences are the bundle-type marker tokens. */
export function onlyBundleTypeMarkerDiffers(a, b) {
  const { sameLength, offsets } = diffOffsets(a, b);
  if (!sameLength || offsets.length === 0) return false;
  const inAnyMarker = (off) =>
    findBundleTypeMarkers(a).some((m) => off >= m.offset && off < m.offset + m.marker.length) ||
    findBundleTypeMarkers(b).some((m) => off >= m.offset && off < m.offset + m.marker.length);
  return offsets.every(inAnyMarker);
}

const norm = (h) => (typeof h === 'string' ? h.trim().toUpperCase() : '');

/**
 * Classify what the certified installer produced, per the release brief:
 *   A = produces the certified STANDALONE build-output hash
 *   B = produces the (expected) bundle-patched INSTALLED hash
 *   C = another hash entirely
 */
export function classifyInstalledHash({
  installedHash,
  certifiedStandaloneHash,
  expectedInstalledHash,
}) {
  const got = norm(installedHash);
  if (!got) return 'C';
  if (got === norm(certifiedStandaloneHash)) return 'A';
  if (got === norm(expectedInstalledHash)) return 'B';
  return 'C';
}

/**
 * Certified verification targets (added after the 2026-10-06 incident).
 *
 * WHY: the A11 runner used to hard-DEFAULT to the v3.79.20 installer while the
 * tree was building v3.79.21. Run bare during the v3.79.21 release it installed
 * the FROZEN v3.79.20 installer, found the v3.79.20 installed hash (== the
 * v3.79.20 EXPECTED hash) and short-circuited to exit 0 — while the "standalone"
 * it diffed was the v3.79.21 build output. A cross-version comparison reported
 * as a PASS.
 *
 * The runner now has NO default target: the caller must name the certified
 * version explicitly, and every version pins all THREE hashes plus the
 * deterministic installer path. Nothing is auto-discovered and "latest" is
 * never guessed.
 */
export const VERIFICATION_TARGETS = Object.freeze({
  '3.79.20': Object.freeze({
    installerPath:
      'src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.20_x64-setup.exe',
    installerHash: '8DC2DA8BA3D3B8140859323467743F9F036B047768793448BA561D2AEF1E688A',
    standaloneHash: '3C2B349AE680E0C2006B50B6254F32ADEC7DEBA108038A34F7C95013EFF6D9BC',
    installedHash: '9244B9C2E96DAE3C03F41CC0E2415B1DD25E567DA70D03F40934E26CA0ADB001',
  }),
  '3.79.21': Object.freeze({
    installerPath:
      'src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.21_x64-setup.exe',
    installerHash: '011FD1716853D06539B5C9D0B1CF854D220D69ED110EB271181A55567945623E',
    standaloneHash: '91A7A982CA5A8DC573148252A714EB43A545DD8654B2FF9D1C9B460979A66D4D',
    installedHash: 'C7E78BA97274C01D828A57B2E521F2817A4EFE1FF721AB4BD4EDBAE51D6306B7',
  }),
  // v3.79.22 — the Atlas compatibility-parity release. Standalone and installer
  // hashed from the fresh GNU release build; the installed hash measured by
  // installing that installer into a disposable temp dir (Tauri's bundle-type
  // marker is the only byte difference; same size).
  //
  // Re-pinned for the follow-up instrument fix (the generic tool_use probe now
  // reuses the proven canonical_read tool, list_tasks).
  // Rebuild commit 620324b; measured 2026-10-07 by
  // `verify-installed-hash.mjs --version 3.79.22`.
  '3.79.22': Object.freeze({
    installerPath:
      'src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.22_x64-setup.exe',
    installerHash: '2F8A26DD93CE6809CAFBB0AAFDB1D7171C00E20C5E566BA55491FF7CC34FB84C',
    standaloneHash: 'E32DBE89DC5905958CB657840699926920996CF2C75C6E1BA3584332C09CF701',
    installedHash: 'B158B85F6AFC87F1CFF16D757E0F881EBF82CED58D9C4BEFFB47D58FAA8B6FF5',
  }),
  // v3.79.23 — the native artifact/document tool-path release. Standalone and
  // installer hashed from the fresh GNU release build; the installed hash measured
  // by installing that installer into a disposable temp dir. Tauri's bundle-type
  // marker is the ONLY byte difference: same size (27,383,426), exactly three
  // bytes differ in `__TAURI_BUNDLE_TYPE_VAR_UNK` → `_NSS` at offset 19,416,901.
  // Measured 2026-10-07 by `verify-installed-hash.mjs --version 3.79.23`.
  //
  // Re-pinned for the WRITE-CHANNEL clarification (runtime commit bfad9fe:
  // `surface_cloud.md` no longer tells a native-capable route to prefer a textual
  // write; the textual protocol lives only in the textual-only dispatch block and
  // the document/capability instructions are route-aware). The renderer assets are
  // embedded in the binary, so the fix changes the executable. Supersedes the
  // earlier v3.79.23 candidates (bc6a46f, 9b4d0a9, e74c35f and 34fbffb).
  '3.79.23': Object.freeze({
    installerPath:
      'src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.23_x64-setup.exe',
    installerHash: '8BCC4667D71ADBA492C5CD4C04F96DEFB2DB3B541B24923279E079D9BD6E4604',
    standaloneHash: 'CAA32EB442822208EC37110547DB512012EBAD8396A23A2927DD4474E9F64128',
    installedHash: '4DE2B800F711D6BD9B2FC649830711F08BF911A45497B450261C1385ABF3B77E',
  }),
});

export const KNOWN_VERIFICATION_VERSIONS = Object.freeze(Object.keys(VERIFICATION_TARGETS));

/**
 * Resolve the EXPLICIT verification target.
 *   - { version }       a known certified version key (preferred);
 *   - { installerPath } an explicit installer path whose file name must name a
 *                       known certified version, so the expected hashes are
 *                       still pinned rather than guessed.
 * A bare call with neither is REFUSED — never a silent default.
 * Returns { ok: true, version, spec, installerPath } or { ok: false, error }.
 */
export function resolveVerificationTarget({ version, installerPath } = {}) {
  const known = KNOWN_VERIFICATION_VERSIONS.join(', ');
  if (version) {
    const spec = VERIFICATION_TARGETS[version];
    if (!spec) {
      return { ok: false, error: `unknown verification version "${version}"; known: ${known}` };
    }
    return { ok: true, version, spec, installerPath: installerPath || spec.installerPath };
  }
  if (installerPath) {
    const m = /_(\d+\.\d+\.\d+)_x64-setup\.exe$/i.exec(installerPath);
    const derived = m ? m[1] : null;
    const spec = derived ? VERIFICATION_TARGETS[derived] : null;
    if (!spec) {
      return {
        ok: false,
        error:
          `explicit installer "${installerPath}" does not name a known certified version; ` +
          `pass --version <${known}> with a known version`,
      };
    }
    return { ok: true, version: derived, spec, installerPath };
  }
  return {
    ok: false,
    error: `no verification target; pass --version <${known}> (or an explicit installer path)`,
  };
}

/**
 * Evaluate one observed run against a PINNED target. Pure (no I/O).
 * Every one of the three certified hashes must match EXACTLY, and the installed
 * artifact must be the same size as the build output and differ from it only by
 * the bundle-type marker. A cross-version run cannot pass.
 */
export function evaluateVerification({
  expected,
  installerHash,
  installedHash,
  installedSize,
  standaloneHash,
  standaloneSize,
  markerOnlyDiffers,
} = {}) {
  const u = (h) => (typeof h === 'string' ? h.trim().toUpperCase() : '');
  if (!expected) {
    return {
      ok: false,
      classification: 'C',
      checks: [{ name: 'target', pass: false, detail: 'no pinned verification target' }],
    };
  }
  const checks = [
    {
      name: 'installer-hash',
      pass: u(installerHash) === u(expected.installerHash),
      detail: `${u(installerHash) || '(none)'} vs expected ${u(expected.installerHash)}`,
    },
    {
      name: 'standalone-hash',
      pass: u(standaloneHash) === u(expected.standaloneHash),
      detail: `${u(standaloneHash) || '(none)'} vs expected ${u(expected.standaloneHash)}`,
    },
    {
      name: 'installed-hash',
      pass: u(installedHash) === u(expected.installedHash),
      detail: `${u(installedHash) || '(none)'} vs expected ${u(expected.installedHash)}`,
    },
    {
      name: 'same-size',
      pass: installedSize === standaloneSize,
      detail: `installed ${installedSize} vs standalone ${standaloneSize}`,
    },
    {
      name: 'marker-only-differs',
      pass: markerOnlyDiffers === true,
      detail: `${markerOnlyDiffers === true}`,
    },
  ];
  const classification = classifyInstalledHash({
    installedHash,
    certifiedStandaloneHash: expected.standaloneHash,
    expectedInstalledHash: expected.installedHash,
  });
  return { ok: checks.every((c) => c.pass), classification, checks };
}
