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
import os from 'node:os';
import path from 'node:path';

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
    installedHashSource: 'measured',
  }),
  '3.79.21': Object.freeze({
    installerPath:
      'src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.21_x64-setup.exe',
    installerHash: '011FD1716853D06539B5C9D0B1CF854D220D69ED110EB271181A55567945623E',
    standaloneHash: '91A7A982CA5A8DC573148252A714EB43A545DD8654B2FF9D1C9B460979A66D4D',
    installedHash: 'C7E78BA97274C01D828A57B2E521F2817A4EFE1FF721AB4BD4EDBAE51D6306B7',
    installedHashSource: 'measured',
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
    installedHashSource: 'measured',
  }),
  // v3.79.23 — the native artifact/document tool-path release. Standalone and
  // installer hashed from the fresh GNU release build; the installed hash measured
  // by installing that installer into a disposable temp dir. Tauri's bundle-type
  // marker is the ONLY byte difference: same size (27,383,938), the marker
  // `__TAURI_BUNDLE_TYPE_VAR_UNK` → `_NSS`. Measured 2026-10-07 by
  // `verify-installed-hash.mjs --version 3.79.23`.
  //
  // Re-pinned for the PRODUCTION-PARITY harness correction (runtime commit 8c05a72:
  // the capability runner resolves `projectId` through production's own resolver
  // and runs production's own `MAX_TOOL_ITERATIONS`; the renderer assets are
  // embedded in the binary, so the fix changes the executable). Supersedes the
  // earlier v3.79.23 candidates (bc6a46f, 9b4d0a9, e74c35f, 34fbffb, bfad9fe).
  '3.79.23': Object.freeze({
    installerPath:
      'src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.23_x64-setup.exe',
    installerHash: '15942E8F95EA0CAC4E32D217561A813B2936678350A3AA1242E642BD90312E03',
    standaloneHash: '768E7FD79B8E8C9371B3E518EE06E9002E88ADE639E050D27D0CCF74F592E07D',
    installedHash: '1C16DEE2166717346CB360C0B2C2ECCEB3B214C23077CF7D437DF05CDC840D8F',
    installedHashSource: 'measured',
  }),
  // v3.79.24 — the Calendar meeting-minutes workflow release (backup coverage for
  // task attachments, meeting-minutes create routing, stable recurring-occurrence
  // association). Standalone + installer hashed from the fresh GNU release build
  // (2026-10-15).
  //
  // The INSTALLED hash is INFERRED, not measured: the brief forbids executing any
  // installer (the operator's v3.79.23 Personal Pilot is the rollback position, and
  // genuine isolation needs a disposable profile/VM). It is derived
  // deterministically from the standalone output with `inferInstalledFromStandalone`
  // — the Tauri bundle-type marker patch `__TAURI_BUNDLE_TYPE_VAR_UNK` →
  // `_NSS`, which is exactly 3 bytes at one offset, same size. Any later EXTRACT or
  // isolated INSTALL run must reproduce this value; until such a run exists this
  // entry must be reported as INFERRED, never as measured.
  '3.79.24': Object.freeze({
    installerPath:
      'src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.24_x64-setup.exe',
    installerHash: '68F187D5AF3DD8948DE2B7F983A61234DB83C6E7BDF2C0FC9E2D909EC57A7C59',
    standaloneHash: '15F596F5EE35E3AE397D21087F6957A5989CD888D52A28252479E2861DB611F4',
    installedHash: '7F4B3773F83F1BFFA8134D600CC65E17E99565440B6C0CBDA672CE60AC5E1C56',
    installedHashSource: 'inferred',
  }),
  // v3.79.25 — the meeting-minutes paste finalization release (meeting-number
  // provenance + long-paste truncation handling). Standalone + installer hashed
  // from the fresh GNU release build (2026-10-15); the standalone carries the
  // pre-bundle `__TAURI_BUNDLE_TYPE_VAR_UNK` marker.
  //
  // The INSTALLED hash is INFERRED, not measured, for the same reason as
  // v3.79.24: the brief forbids executing any installer, and genuine isolation
  // needs a disposable profile/VM. It is derived deterministically from the
  // standalone output with `inferInstalledFromStandalone` (the 3-byte UNK→NSS
  // marker patch, same size). A later EXTRACT or isolated INSTALL run must
  // reproduce this value; until then it is reported as INFERRED.
  '3.79.25': Object.freeze({
    installerPath:
      'src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.25_x64-setup.exe',
    installerHash: '743C4A6E2A074886DA26310421B6BB3CF2963AFC643B92BBB81C37C829CC637F',
    standaloneHash: '0AB62BD80DEA69B6326E21140BE40A3EBE82C2A0C561D98A2525C68B9E9A9E20',
    installedHash: 'EC46DAC1CA645EBC6C5C6E8662C6A30BC0DF28621C557FC0CA40EC3572086B27',
    installedHashSource: 'inferred',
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

// ===========================================================================
// Installer-harness safety (added 2026-10-12)
// ---------------------------------------------------------------------------
// The A11 runner used to install the certified installer into a temp dir
// (`installer /S /D=<temp>`) and delete it, and described itself as "read-only
// with respect to production: installs to a temp dir and removes it".
//
// That claim is FALSE. `/D=` chooses where the FILES land; it does NOT isolate
// the registration side effects. An NSIS installer still writes the HKCU
// uninstall registration for the CURRENT user and (re)creates the Start Menu and
// Desktop shortcuts, replacing any existing installation's shortcuts — and
// deleting the temp dir afterwards leaves dangling registry values pointing at a
// path that no longer exists.
//
// Genuine isolation requires a separate disposable Windows user profile or a VM.
// The functions below make that a POSITIVE, testable decision, and make the
// default a NON-INSTALLING verification.
// ===========================================================================

/** Opt-in env var the operator sets ONLY inside a disposable Windows user/VM. */
export const ISOLATED_INSTALL_PROFILE_ENV = 'GNN_ISOLATED_INSTALL_PROFILE';

/** Tauri app-data identifier (matches `.e2e-tauri/lib/prod-protection.mjs`). */
export const PRODUCTION_DATA_IDENTIFIER = 'com.gunnar.notebook';

/** Default per-user install folder the NSIS install target uses. */
export const PRODUCTION_INSTALL_DIR_SEGMENTS = ['Programs', 'Gunnars Notebook'];

/**
 * Filesystem markers that prove the CURRENT user profile is the real production
 * profile (and therefore not an isolated one). Paths only — reading the registry
 * is deliberately avoided.
 */
export function productionProfileMarkers({ appData = '', localAppData = '' } = {}) {
  const out = [];
  if (appData) out.push(`${appData}/${PRODUCTION_DATA_IDENTIFIER}`);
  if (localAppData) out.push(`${localAppData}/${PRODUCTION_INSTALL_DIR_SEGMENTS.join('/')}`);
  return out;
}

/** True when any production profile marker exists. `exists` is injectable. */
export function productionProfilePresent({ appData = '', localAppData = '', exists } = {}) {
  const probe = typeof exists === 'function' ? exists : () => false;
  return productionProfileMarkers({ appData, localAppData }).some((p) => {
    try {
      return probe(p) === true;
    } catch {
      return false;
    }
  });
}

/**
 * Positively establish that an ACTUAL installer execution is permitted.
 *
 * A temp `--installer-dir` (/D=) is NOT isolation. Isolation must be attested by
 * the operator (`GNN_ISOLATED_INSTALL_PROFILE=1`) AND the production profile
 * markers must be ABSENT under the current user. Returns `{ ok, reason }`.
 */
export function decideInstallIsolation({ env = {}, productionProfilePresent: profilePresent = false } = {}) {
  if (!env || env[ISOLATED_INSTALL_PROFILE_ENV] !== '1') {
    return {
      ok: false,
      reason:
        `installer execution requires a genuinely isolated Windows user/VM; ` +
        `set ${ISOLATED_INSTALL_PROFILE_ENV}=1 only inside a disposable profile`,
    };
  }
  if (profilePresent) {
    return {
      ok: false,
      reason:
        'the production application profile is present under this user — refusing to ' +
        'execute the installer in a non-isolated production profile',
    };
  }
  return { ok: true, reason: 'isolated install profile attested and production markers absent' };
}

/** Verification strategies, most trustworthy first. */
export const VERIFICATION_MODES = Object.freeze({
  /** Execute the installer — permitted ONLY in a genuinely isolated profile. */
  INSTALL_ISOLATED: 'install-isolated',
  /** Extract the package with an NSIS-aware archiver — no install, verified. */
  EXTRACT: 'extract',
  /** Infer the installed bytes from the standalone build output — not verified. */
  INFER: 'infer',
  /** The caller asked to install but isolation could not be established. */
  BLOCKED_INSTALL_NOT_ISOLATED: 'blocked-install-not-isolated',
  /** No non-installing method is available and installing is refused. */
  BLOCKED_NO_METHOD: 'blocked-no-method',
});

/**
 * Decide how to verify, WITHOUT side effects. Installation is considered ONLY
 * when explicitly requested AND positively isolated; otherwise a non-installing
 * method is preferred, and if none exists the result is BLOCKED.
 */
export function planVerification({
  installRequested = false,
  isolatedInstall = false,
  extractorAvailable = false,
  standaloneAvailable = false,
  standaloneHasUnkMarker = false,
} = {}) {
  if (installRequested) {
    return isolatedInstall
      ? { mode: VERIFICATION_MODES.INSTALL_ISOLATED }
      : {
          mode: VERIFICATION_MODES.BLOCKED_INSTALL_NOT_ISOLATED,
          reason:
            'refusing to execute the installer outside a genuinely isolated Windows user/VM profile',
        };
  }
  if (extractorAvailable) return { mode: VERIFICATION_MODES.EXTRACT };
  if (standaloneAvailable && standaloneHasUnkMarker) return { mode: VERIFICATION_MODES.INFER };
  return {
    mode: VERIFICATION_MODES.BLOCKED_NO_METHOD,
    reason:
      'no non-installing verification method available (no NSIS extractor and no ' +
      'standalone build output to infer from); executing the installer is refused outside ' +
      'a genuinely isolated profile',
  };
}

/** Where the "installed" bytes under test came from. */
export const INSTALLED_CONTENTS_SOURCE = Object.freeze({
  EXTRACTED: 'extracted-from-installer',
  INSTALLED: 'installed-in-isolated-profile',
  INFERRED: 'inferred-from-standalone',
});

/**
 * Classify a contents source as VERIFIED package contents vs INFERRED. Only the
 * extracted / genuinely-installed bytes are verified package contents; bytes
 * derived from the standalone build output are INFERRED and must be reported as
 * such.
 */
export function classifyInstalledContents(source) {
  if (source === INSTALLED_CONTENTS_SOURCE.INFERRED) {
    return {
      contentsVerified: false,
      inferred: true,
      label: 'INFERRED — NOT verified package contents',
    };
  }
  if (
    source === INSTALLED_CONTENTS_SOURCE.EXTRACTED ||
    source === INSTALLED_CONTENTS_SOURCE.INSTALLED
  ) {
    return {
      contentsVerified: true,
      inferred: false,
      label: 'VERIFIED — contents obtained from the package itself',
    };
  }
  return { contentsVerified: false, inferred: false, label: 'UNKNOWN SOURCE' };
}

/**
 * Infer the post-bundle installed bytes from the standalone build output by
 * applying the deterministic bundle-type marker patch (`…_VAR_UNK` → `…_VAR_NSS`)
 * to the LAST UNK marker. Returns a NEW buffer, or null when the input carries no
 * UNK marker. Never executes anything and never mutates the input.
 */
export function inferInstalledFromStandalone(standaloneBuf) {
  if (!Buffer.isBuffer(standaloneBuf) || standaloneBuf.length === 0) return null;
  const unk = findBundleTypeMarkers(standaloneBuf).filter((m) => m.token === BUNDLE_TYPE_UNKNOWN_TOKEN);
  if (unk.length === 0) return null;
  const last = unk[unk.length - 1];
  const copy = Buffer.from(standaloneBuf);
  copy.write('NSS', last.offset + MARKER.length, 'ascii');
  return copy;
}

/** The prefix every temp directory this harness creates carries. */
export const TEMP_DIR_PREFIX = 'gn-hash-';

/**
 * True when `dir` is a directory THIS harness created: strictly under the OS
 * temp root with the harness prefix. Cleanup calls this so it can never reach a
 * production directory or a pre-existing folder.
 */
export function isOwnTempDir(dir, { tmpRoot = os.tmpdir(), prefix = TEMP_DIR_PREFIX } = {}) {
  if (!dir || typeof dir !== 'string') return false;
  const root = path.resolve(tmpRoot);
  const resolved = path.resolve(dir);
  if (resolved === root) return false;
  if (!resolved.startsWith(root + path.sep)) return false;
  return path.basename(resolved).startsWith(prefix);
}
