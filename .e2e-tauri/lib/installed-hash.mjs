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
