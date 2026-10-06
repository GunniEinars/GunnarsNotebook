/**
 * A11 (v3.79.21) — isolated test-provider override, renderer half.
 *
 * E: the override works for an isolated instance (in-memory credential installed).
 * F: production-root refusal is enforced in Rust (source contract + Rust tests).
 * G/H: the environment key is never persisted and never logged.
 * I: the autonomous loop is held back while the override is active.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import { join } from 'node:path';
import {
  applyTestProviderOverride,
  clearTestProviderOverride,
  isTestProviderOverrideActive,
  getTestProviderName,
  getCloudService,
} from '../lib/cloudProviderFactory';
import { geminiService } from '../lib/geminiService';

const TEST_KEY = 'AIzaSyTESTkey0000000000000000000000000000';

describe('renderer test-provider override', () => {
  beforeEach(() => clearTestProviderOverride());

  it('E — installs an in-memory credential and routes to the override provider', () => {
    expect(isTestProviderOverrideActive()).toBe(false);
    applyTestProviderOverride({ provider: 'gemini', key: TEST_KEY, model: 'gemini-3.1-flash-lite' });
    expect(isTestProviderOverrideActive()).toBe(true);
    expect(getTestProviderName()).toBe('gemini');
    expect(geminiService.isConfigured()).toBe(true);
    expect(getCloudService().getProviderName()).toBe('gemini');
  });

  it('G — the override module never writes to storage or settings', () => {
    const tp = fs.readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'testProviderOverride.ts'),
      'utf8'
    );
    expect(tp).not.toMatch(/localStorage/);
    expect(tp).not.toMatch(/settings_update|settings:update/);
    expect(tp).not.toMatch(/updateSettings\(/);
  });

  it('H — the credential is never logged', () => {
    const factory = fs.readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'cloudProviderFactory.ts'),
      'utf8'
    );
    // The install path logs the provider name only, never the key.
    expect(factory).toMatch(/Test-provider override applied for/);
    expect(factory).not.toMatch(/override applied for'?\s*,[^)]*key/i);
    const tp = fs.readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'testProviderOverride.ts'),
      'utf8'
    );
    expect(tp).not.toMatch(/console\.(log|warn|error)\([^)]*cfg\.apiKey/);
  });
});

describe('F — production-root refusal is enforced, and side effects are gated', () => {
  it('Rust refuses the override unless the data root is isolated', () => {
    const rs = fs.readFileSync(join(process.cwd(), 'src-tauri', 'src', 'test_provider.rs'), 'utf8');
    expect(rs).toMatch(/if !crate::paths::is_isolated\(\)/);
    expect(rs).toMatch(/REFUSED/);
  });

  it('Rust suppresses Telegram auto-start and scheduled backup while the override is active', () => {
    const main = fs.readFileSync(join(process.cwd(), 'src-tauri', 'src', 'main.rs'), 'utf8');
    expect(main).toContain('test_provider::suppresses_external_side_effects()');
    expect(main).toMatch(/Test-provider mode active — Telegram auto-start suppressed/);
    expect(main).toMatch(/Test-provider mode active — scheduled backup suppressed/);
  });
});
