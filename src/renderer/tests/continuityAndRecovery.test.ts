/**
 * UX continuity + recovery + IPC contract guards (polish pass).
 *
 * These pin the three things this pass fixed, in the form that can actually go
 * red again: a data-change refresh must not tear a page down, the fatal-error
 * screen must be reachable and sanitized, and the AI telemetry window must be
 * passed under the one name that reaches the command.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const invocations: Array<{ channel: string; args: any }> = [];

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: async (channel: string, args?: any) => {
      invocations.push({ channel, args });
      return [] as any;
    },
  },
}));

import { sanitizeErrorForDisplay, renderFatalErrorScreen } from '../lib/fatalError';
import { ipc } from '../lib/ipc';

const rendererPath = (...parts: string[]) => join(process.cwd(), 'src', 'renderer', ...parts);
const readRenderer = (...parts: string[]) => readFileSync(rendererPath(...parts), 'utf8');

beforeEach(() => {
  invocations.length = 0;
  document.body.innerHTML = '<div id="root"></div>';
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('a data-change refresh must not tear a page down', () => {
  /**
   * The regression this pass fixes: `setLoading(true)` on every refresh plus a
   * full-page `if (loading)` gate meant each `DATA_CHANGED_EVENT` unmounted the
   * tab content — discarding the Project Pulse result, the onboarding confirmation,
   * and the Atlas panel's expansion state. The gate must be a FIRST-PAINT gate.
   */
  it.each([
    ['pages/ProjectDetail.tsx', 'loadedIdRef.current !== (id ?? null)'],
    ['components/project/DeliverablesTracker.tsx', 'loadedIdRef.current !== projectId'],
    ['pages/Dashboard.tsx', '!hasLoadedRef.current'],
  ])('%s gates its loading state on the first load, not on a refresh', (file, marker) => {
    const src = readRenderer(file);
    expect(src, `${file} must keep the first-paint gate`).toContain(marker);
    // And the ungated form must not have crept back in.
    expect(src).not.toMatch(/\n\s*if \(loading\) \{/);
  });

  it('the refreshing load still runs — fresh data is not suppressed', () => {
    // The fix is about the GATE, never about skipping the fetch: a page that
    // stopped refreshing would be a worse bug than the one being fixed.
    for (const file of ['pages/ProjectDetail.tsx', 'pages/Dashboard.tsx', 'components/project/DeliverablesTracker.tsx']) {
      const src = readRenderer(file);
      expect(src, `${file} must still set loading on each load`).toContain('setLoading(true)');
    }
  });
});

describe('fatal-error recovery', () => {
  it('redacts paths, keys, bearer tokens and opaque tokens', () => {
    expect(sanitizeErrorForDisplay('Failed to read C:\\Users\\goe\\AppData\\Roaming\\app\\database\\gunnars.db'))
      .toBe('Failed to read <path>');
    expect(sanitizeErrorForDisplay('request rejected: Bearer sk-or-v1-abcdef0123456789abcdef'))
      .toBe('request rejected: Bearer <redacted>');
    expect(sanitizeErrorForDisplay('key sk-abcdefghijklmnop is invalid')).toContain('<redacted-key>');
    expect(sanitizeErrorForDisplay('token 123456:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw')).toContain('<redacted-token>');
    expect(sanitizeErrorForDisplay('a'.repeat(60))).toBe('<redacted-token>');
  });

  it('keeps an ordinary message readable', () => {
    expect(sanitizeErrorForDisplay('Cannot read properties of undefined (reading "id")'))
      .toBe('Cannot read properties of undefined (reading "id")');
  });

  it('renders a recovery screen with a reload action and the sanitized cause', () => {
    renderFatalErrorScreen({ message: 'Boom' });
    const root = document.getElementById('root')!;
    expect(root.textContent).toContain('Boom');
    expect(root.textContent).toMatch(/nothing was lost/i);
    const reload = document.getElementById('gn-fatal-reload');
    expect(reload, 'the dead-end page had no way forward').not.toBeNull();
    expect(reload!.textContent).toMatch(/reload/i);
  });

  it('escapes a message so it cannot inject markup', () => {
    renderFatalErrorScreen({ message: '<img src=x onerror=alert(1)>' });
    const root = document.getElementById('root')!;
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('only takes over the root when nothing is mounted', () => {
    const src = readRenderer('main.tsx');
    // The guard that keeps a live app alive for an error React survives.
    expect(src).toContain('childElementCount > 0');
    expect(src).toMatch(/renderFatalErrorScreen/);
    // And the old destructive inline dump is gone.
    expect(src).not.toContain('Application Error');
  });

  it('records unhandled rejections instead of dropping them silently', () => {
    expect(readRenderer('main.tsx')).toContain('unhandledrejection');
  });
});

describe('ai_performance_list contract', () => {
  it('sends the Rust parameter under the name Tauri maps (hoursBack)', async () => {
    await ipc.aiPerformance.list(7);
    expect(invocations).toHaveLength(1);
    expect(invocations[0].channel).toBe('ai:performanceList');
    // `hours_back` or `limit` here would be silently ignored by the command and
    // return its 24-hour default, which is exactly how this defect hid.
    expect(invocations[0].args).toEqual({ hoursBack: 7 });
    expect(Object.keys(invocations[0].args)).not.toContain('hours_back');
    expect(Object.keys(invocations[0].args)).not.toContain('limit');
  });

  it('omitting the window still sends the key, so the default is the command’s to choose', async () => {
    await ipc.aiPerformance.list();
    expect(invocations[0].args).toEqual({ hoursBack: undefined });
  });

  it('no caller anywhere hand-writes the wrong key for that command', () => {
    const src = readRenderer('components/performance/PerformanceMonitor.tsx');
    expect(src).toContain('ipc.aiPerformance.list(');
    expect(src).not.toMatch(/ai[:_]performanceList',\s*\{[^}]*limit/);
  });
});
