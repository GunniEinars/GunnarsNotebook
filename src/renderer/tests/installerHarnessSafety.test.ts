/**
 * Installer verification harness — safety regressions (2026-10-12).
 *
 * The A11 runner (`verify-installed-hash.mjs`) used to install the certified
 * installer into a temp dir (`installer /S /D=<dir>`) and delete it, calling
 * that "read-only with respect to production". It is not: an NSIS installer
 * still writes the HKCU uninstall registration and (re)creates the Start Menu
 * and Desktop shortcuts for the CURRENT user.
 *
 * These tests pin the corrected contract: installer execution is refused unless
 * a genuinely isolated Windows user/VM is positively established, the routine
 * verification never installs, and cleanup can only ever touch the harness's own
 * temp directories. Nothing here executes the installer or launches the app.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import {
  ISOLATED_INSTALL_PROFILE_ENV,
  PRODUCTION_DATA_IDENTIFIER,
  PRODUCTION_INSTALL_DIR_SEGMENTS,
  productionProfileMarkers,
  productionProfilePresent,
  decideInstallIsolation,
  planVerification,
  VERIFICATION_MODES,
  INSTALLED_CONTENTS_SOURCE,
  classifyInstalledContents,
  inferInstalledFromStandalone,
  isOwnTempDir,
  TEMP_DIR_PREFIX,
  findBundleTypeMarkers,
} from '../../../.e2e-tauri/lib/installed-hash.mjs';

const RUNNER_SRC = fs.readFileSync(
  join(process.cwd(), '.e2e-tauri', 'verify-installed-hash.mjs'),
  'utf8'
);

// ---------------------------------------------------------------------------
// 1 + 5 — installation requires positive isolation; otherwise BLOCKED
// ---------------------------------------------------------------------------

describe('installer execution requires a positively isolated profile', () => {
  it('refuses without the explicit isolated-profile opt-in', () => {
    const r = decideInstallIsolation({ env: {} });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/isolated/i);
  });

  it('accepts only the exact opt-in value "1"', () => {
    for (const v of ['', 'true', 'yes', 'TRUE', '2']) {
      expect(decideInstallIsolation({ env: { [ISOLATED_INSTALL_PROFILE_ENV]: v } }).ok).toBe(false);
    }
    expect(decideInstallIsolation({ env: { [ISOLATED_INSTALL_PROFILE_ENV]: '1' } }).ok).toBe(true);
  });

  it('refuses even with the opt-in when the production profile is present', () => {
    const r = decideInstallIsolation({
      env: { [ISOLATED_INSTALL_PROFILE_ENV]: '1' },
      productionProfilePresent: true,
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/production/i);
  });

  it('a temp install DIRECTORY does not establish isolation (no dir input at all)', () => {
    // planVerification has no notion of `--installer-dir`; installing is decided
    // solely by the explicit flag and a positively isolated profile.
    const r = planVerification({
      installRequested: true,
      isolatedInstall: false,
      extractorAvailable: true,
      standaloneAvailable: true,
      standaloneHasUnkMarker: true,
    });
    expect(r.mode).toBe(VERIFICATION_MODES.BLOCKED_INSTALL_NOT_ISOLATED);
  });
});

// ---------------------------------------------------------------------------
// 3 — never install unless explicitly asked AND isolated
// ---------------------------------------------------------------------------

describe('planVerification', () => {
  it('never installs when install was not requested, even if fully capable', () => {
    for (const r of [
      planVerification({ installRequested: false, isolatedInstall: true }),
      planVerification({ installRequested: false, extractorAvailable: true }),
      planVerification({ installRequested: false, standaloneAvailable: true, standaloneHasUnkMarker: true }),
    ]) {
      expect(r.mode).not.toBe(VERIFICATION_MODES.INSTALL_ISOLATED);
    }
  });

  it('installs only when requested AND isolated', () => {
    expect(planVerification({ installRequested: true, isolatedInstall: true }).mode).toBe(
      VERIFICATION_MODES.INSTALL_ISOLATED
    );
  });

  it('prefers non-installing extraction over inference', () => {
    expect(
      planVerification({ extractorAvailable: true, standaloneAvailable: true, standaloneHasUnkMarker: true }).mode
    ).toBe(VERIFICATION_MODES.EXTRACT);
  });

  it('falls back to inference when no extractor is available', () => {
    expect(
      planVerification({ extractorAvailable: false, standaloneAvailable: true, standaloneHasUnkMarker: true }).mode
    ).toBe(VERIFICATION_MODES.INFER);
  });

  it('reports BLOCKED when no non-installing method exists', () => {
    const r = planVerification({ extractorAvailable: false, standaloneAvailable: false });
    expect(r.mode).toBe(VERIFICATION_MODES.BLOCKED_NO_METHOD);
    expect(r.reason).toMatch(/refused|no non-installing/i);
  });

  it('does not infer when the standalone output carries no UNK marker', () => {
    expect(
      planVerification({ standaloneAvailable: true, standaloneHasUnkMarker: false }).mode
    ).toBe(VERIFICATION_MODES.BLOCKED_NO_METHOD);
  });
});

// ---------------------------------------------------------------------------
// 6 — verified package contents vs inferred contents
// ---------------------------------------------------------------------------

describe('verified vs inferred contents', () => {
  it('treats extracted and genuinely-installed bytes as VERIFIED', () => {
    for (const s of [INSTALLED_CONTENTS_SOURCE.EXTRACTED, INSTALLED_CONTENTS_SOURCE.INSTALLED]) {
      const c = classifyInstalledContents(s);
      expect(c.contentsVerified).toBe(true);
      expect(c.inferred).toBe(false);
    }
  });

  it('treats inferred bytes as NOT verified and labels them so', () => {
    const c = classifyInstalledContents(INSTALLED_CONTENTS_SOURCE.INFERRED);
    expect(c.contentsVerified).toBe(false);
    expect(c.inferred).toBe(true);
    expect(c.label).toMatch(/INFERRED/);
  });

  it('an unknown source is never reported as verified', () => {
    expect(classifyInstalledContents('anything-else').contentsVerified).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// inference mechanics
// ---------------------------------------------------------------------------

describe('inferInstalledFromStandalone', () => {
  const MARKER = '__TAURI_BUNDLE_TYPE_VAR_';
  const mk = (token: string) => Buffer.from(`xxxx${MARKER}${token}yyyy`, 'ascii');

  it('patches the UNK marker to NSS in a copy, leaving the input untouched', () => {
    const original = mk('UNK');
    const snapshot = Buffer.from(original);
    const inferred = inferInstalledFromStandalone(original);
    expect(inferred).not.toBeNull();
    expect(inferred!.length).toBe(original.length);
    expect(findBundleTypeMarkers(inferred!)[0].token).toBe('NSS');
    // Input is not mutated.
    expect(original.equals(snapshot)).toBe(true);
    expect(findBundleTypeMarkers(original)[0].token).toBe('UNK');
  });

  it('returns null when there is no UNK marker to patch', () => {
    expect(inferInstalledFromStandalone(mk('NSS'))).toBeNull();
    expect(inferInstalledFromStandalone(Buffer.from('no marker here', 'ascii'))).toBeNull();
    expect(inferInstalledFromStandalone(Buffer.alloc(0))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 4 — cleanup can only ever touch the harness's own temp directories
// ---------------------------------------------------------------------------

describe('temp cleanup containment', () => {
  it('accepts only dirs under the OS temp root carrying the harness prefix', () => {
    expect(isOwnTempDir(join(os.tmpdir(), `${TEMP_DIR_PREFIX}abc`))).toBe(true);
    expect(isOwnTempDir(join(os.tmpdir(), `${TEMP_DIR_PREFIX}install-xyz`))).toBe(true);
  });

  it('refuses the temp root itself, un-prefixed dirs and production paths', () => {
    expect(isOwnTempDir(os.tmpdir())).toBe(false);
    expect(isOwnTempDir(join(os.tmpdir(), 'some-other-tool'))).toBe(false);
    expect(isOwnTempDir(process.cwd())).toBe(false);
    expect(isOwnTempDir('C:/Users/goe/AppData/Local/Programs/Gunnars Notebook')).toBe(false);
    expect(isOwnTempDir(undefined as unknown as string)).toBe(false);
    expect(isOwnTempDir('')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// production-profile detection (markers, never the registry)
// ---------------------------------------------------------------------------

describe('production profile markers', () => {
  it('includes the app-data identifier and the default install folder', () => {
    const markers = productionProfileMarkers({ appData: 'R', localAppData: 'L' });
    expect(markers.some((m) => m.includes(PRODUCTION_DATA_IDENTIFIER))).toBe(true);
    expect(markers.some((m) => m.includes(PRODUCTION_INSTALL_DIR_SEGMENTS.join('/')))).toBe(true);
  });

  it('reports presence through the injected exists predicate', () => {
    expect(productionProfilePresent({ appData: 'R', localAppData: 'L', exists: () => true })).toBe(true);
    expect(productionProfilePresent({ appData: 'R', localAppData: 'L', exists: () => false })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// runner source-level safety invariants (what a unit test can still prove)
// ---------------------------------------------------------------------------

describe('verify-installed-hash.mjs never mutates the user profile', () => {
  it('contains no registry mutation of any kind', () => {
    expect(RUNNER_SRC).not.toMatch(/\breg(\.exe)?["']?\s*[,)]?\s*['"]?(add|delete|import|load|restore|copy|save|export)\b/i);
  });

  it('executes the installer at exactly ONE site', () => {
    const calls = RUNNER_SRC.match(/execFileSync\(\s*installer\b/g) || [];
    expect(calls).toHaveLength(1);
  });

  it('gates that one execution behind --install and the isolated-profile decision', () => {
    expect(RUNNER_SRC).toContain('install: false');
    expect(RUNNER_SRC).toContain("a === '--install'");
    expect(RUNNER_SRC).toContain('installRequested: args.install');
    expect(RUNNER_SRC).toContain('decideInstallIsolation');
    expect(RUNNER_SRC).toContain('VERIFICATION_MODES.BLOCKED_INSTALL_NOT_ISOLATED');
    // The blocked path exits with the dedicated BLOCKED code.
    expect(RUNNER_SRC).toContain('blocked: true');
    expect(RUNNER_SRC).toContain('emitAndExit(blockedResult(');
  });

  it('only removes its own temp dirs through the guarded helper', () => {
    expect(RUNNER_SRC).toContain('isOwnTempDir');
    const rmCalls = RUNNER_SRC.match(/fs\.rmSync\(/g) || [];
    expect(rmCalls).toHaveLength(1); // inside safeRemoveTemp only
    expect(RUNNER_SRC).not.toMatch(/remove-Item|Remove-Item/i);
  });

  it('implements no snapshot-and-restore workaround', () => {
    expect(RUNNER_SRC).not.toMatch(/reg(\.exe)?['"]?\s*,\s*\[['"]?(export|import|save|restore)/i);
    expect(RUNNER_SRC).not.toMatch(/snapshot.*registry|registry.*snapshot/i);
  });

  it('reports the contents source and its verification status', () => {
    expect(RUNNER_SRC).toContain('installedContentsSource: observed.source');
    expect(RUNNER_SRC).toContain('contentsVerified: contents.contentsVerified');
  });
});
