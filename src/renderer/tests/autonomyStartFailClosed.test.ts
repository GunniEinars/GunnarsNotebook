/**
 * A11 (v3.79.21) — the autonomy start site refuses when the settings store
 * could not be read, even though the toggle value it can see is the `true`
 * default. The decision is a pure function so it is testable without booting the
 * heavyweight autonomous-agent barrel.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { join } from 'node:path';
import { decideAutonomyStart } from '../lib/autonomousAgent/startDecision';

describe('decideAutonomyStart', () => {
  it('refuses when the settings could not be read, even though the toggle is on', () => {
    const d = decideAutonomyStart(true, true);
    expect(d.start).toBe(false);
    expect(d.reason).toBe('hydration_failed');
    // The whole point: the visible value is the `true` default and must not win.
    expect(decideAutonomyStart(true, false).start).toBe(true);
  });

  it('refuses when the user turned it off', () => {
    expect(decideAutonomyStart(false, false)).toEqual({ start: false, reason: 'disabled' });
  });

  it('starts when readable and enabled (the fresh-install default)', () => {
    expect(decideAutonomyStart(true, false)).toEqual({ start: true });
  });

  it('hydration failure takes precedence over the disabled branch', () => {
    expect(decideAutonomyStart(false, true).reason).toBe('hydration_failed');
  });

  it('refuses in isolated test-provider mode (no external side effects by default)', () => {
    const d = decideAutonomyStart(true, false, true);
    expect(d.start).toBe(false);
    expect(d.reason).toBe('external_suppressed');
    // A readable, enabled store with no suppression still starts.
    expect(decideAutonomyStart(true, false, false).start).toBe(true);
  });

  it('SOURCE CONTRACT: the start site actually consults the fallback flag', () => {
    const src = fs.readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'autonomousAgent', 'index.ts'),
      'utf8'
    );
    expect(src).toContain('decideAutonomyStart(');
    expect(src).toContain('hasAiSettingsHydrationFailed()');
    // It must not start on a bare toggle read any more.
    expect(src).not.toMatch(/if\s*\(\s*useAiSettingsStore\.getState\(\)\.autonomousAgentEnabled\s*\)/);
  });
});
