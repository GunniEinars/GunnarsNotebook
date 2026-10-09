/**
 * Checkpoint 2b-3B0-N2B — native/renderer acceptance-isolation guards.
 *
 * Proves the renderer startup state machine:
 *   • the four explicit states and their transitions (never a bare boolean);
 *   • single-flight native status resolution;
 *   • fail-closed on IPC failure / malformed status (never a silent NORMAL);
 *   • boot effects are permitted ONLY after a confirmed NORMAL startup;
 *   • the acceptance / unresolved / failed states suppress the AI monitor,
 *     autopilot, autonomous loop, watchers, RFI notification, playbook engine and
 *     the status-dot provider probes;
 *   • the REAL `tauriAdapter` maps the status channel and sends no argument;
 *   • the new startup path never touches model-origin mutation authority.
 *
 * The native status transport is the setup.ts `window.__TAURI__.core.invoke`
 * mock; the real adapter is exercised so the channel map is covered. No provider
 * or model is ever called: the cloud seam is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import '../i18n';

const RENDERER = join(__dirname, '..');

// The real tauriAdapter's transport. Controlled per test.
const tauriInvoke = (window as any).__TAURI__.core.invoke as ReturnType<typeof vi.fn>;

// AiStatusDots cloud seam — never a real provider call.
const runCloudModelTest = vi.fn(async () => 'ok' as const);
vi.mock('../lib/cloudProviderFactory', () => ({
  getCloudService: () => ({ isConfigured: () => true, getProviderName: () => 'openrouter' }),
  getCloudServiceSync: () => ({ isConfigured: () => true, getProviderName: () => 'openrouter' }),
  getCachedCloudTestResult: () => null,
  isTestProviderOverrideActive: () => false,
  getTestProviderName: () => null,
  runCloudModelTest: () => runCloudModelTest(),
}));
vi.mock('../lib/cloudHealth', () => ({
  getProviderHealth: () => ({ state: 'unknown', code: 'UNKNOWN', at: 0 }),
}));

/** A fresh module instance (acceptance state is process-terminal by design). */
async function freshAcceptanceMode() {
  vi.resetModules();
  return await import('../lib/acceptanceMode');
}

function callsTo(cmd: string): unknown[] {
  return (tauriInvoke.mock.calls as unknown[][]).filter(([c]) => c === cmd);
}
function healthCalls(): unknown[] {
  return (tauriInvoke.mock.calls as unknown[][]).filter(([c]) => c !== 'acceptance_mode_status');
}

beforeEach(() => {
  tauriInvoke.mockReset();
  tauriInvoke.mockResolvedValue(null);
  runCloudModelTest.mockClear();
});

describe('2b-3B0-N2B — the native acceptance state machine', () => {
  it('status is initially UNRESOLVED (never a bare false)', async () => {
    const mod = await freshAcceptanceMode();
    expect(mod.getAcceptanceModeState()).toBe('UNRESOLVED');
    expect(mod.bootEffectsAllowed()).toBe(false);
  });

  it('native status resolves to NORMAL and admits effects', async () => {
    tauriInvoke.mockResolvedValue({ active: false, mode: 'normal' });
    const mod = await freshAcceptanceMode();
    await expect(mod.initAcceptanceMode()).resolves.toBe('NORMAL');
    expect(mod.getAcceptanceModeState()).toBe('NORMAL');
    expect(mod.bootEffectsAllowed()).toBe(true);
  });

  it('native status resolves to ACCEPTANCE and suppresses effects', async () => {
    tauriInvoke.mockResolvedValue({ active: true, mode: 'acceptance' });
    const mod = await freshAcceptanceMode();
    await expect(mod.initAcceptanceMode()).resolves.toBe('ACCEPTANCE');
    expect(mod.getAcceptanceModeState()).toBe('ACCEPTANCE');
    expect(mod.bootEffectsAllowed()).toBe(false);
  });

  it('an IPC failure becomes FAILED, not NORMAL', async () => {
    tauriInvoke.mockRejectedValue(new Error('ipc down'));
    const mod = await freshAcceptanceMode();
    await expect(mod.initAcceptanceMode({ attempts: 1 })).resolves.toBe('FAILED');
    expect(mod.getAcceptanceModeState()).toBe('FAILED');
    expect(mod.bootEffectsAllowed()).toBe(false);
  });

  it('a null or inconsistent status is FAILED (fail closed)', async () => {
    const bads: unknown[] = [
      null,
      undefined,
      'x',
      42,
      { active: true, mode: 'normal' },
      { mode: 'acceptance' },
      { active: true },
      { active: false, mode: 'weird' },
    ];
    for (const bad of bads) {
      tauriInvoke.mockResolvedValue(bad);
      const mod = await freshAcceptanceMode();
      await expect(mod.initAcceptanceMode({ attempts: 1 })).resolves.toBe('FAILED');
    }
  });

  it('only an explicit acceptance assertion yields ACCEPTANCE', async () => {
    const mod = await freshAcceptanceMode();
    expect(mod.interpretAcceptanceStatus({ active: true, mode: 'acceptance' })).toBe('ACCEPTANCE');
    expect(mod.interpretAcceptanceStatus({ active: false, mode: 'normal' })).toBe('NORMAL');
    expect(mod.interpretAcceptanceStatus({ active: true, mode: 'normal' })).toBe('FAILED');
    expect(mod.interpretAcceptanceStatus({ mode: 'acceptance' })).toBe('FAILED');
    expect(mod.interpretAcceptanceStatus({ active: 'yes', mode: 'acceptance' })).toBe('FAILED');
    expect(mod.interpretAcceptanceStatus(null)).toBe('FAILED');
  });

  it('concurrent initialization is single-flight', async () => {
    let calls = 0;
    tauriInvoke.mockImplementation(async () => {
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { active: false, mode: 'normal' };
    });
    const mod = await freshAcceptanceMode();
    const results = await Promise.all([
      mod.initAcceptanceMode(),
      mod.initAcceptanceMode(),
      mod.initAcceptanceMode(),
    ]);
    expect(results).toEqual(['NORMAL', 'NORMAL', 'NORMAL']);
    expect(calls).toBe(1);
  });

  it('acceptance, unresolved and failed all suppress boot effects', async () => {
    const mod = await freshAcceptanceMode();
    expect(mod.bootEffectsAllowed('ACCEPTANCE')).toBe(false);
    expect(mod.bootEffectsAllowed('UNRESOLVED')).toBe(false);
    expect(mod.bootEffectsAllowed('FAILED')).toBe(false);
    expect(mod.bootEffectsAllowed('NORMAL')).toBe(true);
  });

  it('the real tauriAdapter maps the status channel and sends no argument', async () => {
    tauriInvoke.mockResolvedValue({ active: false, mode: 'normal' });
    const mod = await freshAcceptanceMode();
    await mod.initAcceptanceMode({ attempts: 1 });
    const call = callsTo('acceptance_mode_status');
    expect(call.length).toBe(1);
    // The only argument object is empty: no mode-setting parameter is ever sent.
    expect((call[0] as [string, unknown])[1]).toEqual({});
  });
});

describe('2b-3B0-N2B-R1 — the strict native status contract', () => {
  it('accepts exactly the two valid native responses', async () => {
    const mod = await freshAcceptanceMode();
    expect(mod.interpretAcceptanceStatus({ active: false, mode: 'normal' })).toBe('NORMAL');
    expect(mod.interpretAcceptanceStatus({ active: true, mode: 'acceptance' })).toBe('ACCEPTANCE');
  });

  it('rejects every non-contract, malformed or inconsistent response', async () => {
    const mod = await freshAcceptanceMode();
    const bads: unknown[] = [
      {}, // empty object
      { healthy: true }, // unrelated health object
      null, // null
      undefined, // undefined
      [], // array
      { mode: 'normal' }, // missing active
      { active: false }, // missing mode
      { active: 'false', mode: 'normal' }, // incorrect active type
      { active: 0, mode: 'normal' }, // incorrect active type
      { active: false, mode: 'unknown' }, // unknown mode
      { active: true, mode: 'normal' }, // inconsistent
      { active: false, mode: 'acceptance' }, // inconsistent
      { active: true }, // missing mode
      { mode: 'acceptance' }, // missing active
      { active: 'yes', mode: 'acceptance' }, // incorrect active type
      'x',
      42,
      true,
    ];
    for (const bad of bads) {
      expect(mod.interpretAcceptanceStatus(bad), JSON.stringify(bad) ?? String(bad)).toBe('FAILED');
    }
  });

  it('a malformed status terminates in FAILED and admits no boot effects', async () => {
    tauriInvoke.mockResolvedValue({ healthy: true });
    const mod = await freshAcceptanceMode();
    await expect(mod.initAcceptanceMode({ attempts: 1 })).resolves.toBe('FAILED');
    expect(mod.getAcceptanceModeState()).toBe('FAILED');
    expect(mod.bootEffectsAllowed()).toBe(false);
  });

  it('a malformed status cannot start autonomous processing', async () => {
    tauriInvoke.mockResolvedValue({ healthy: true });
    const mod = await freshAcceptanceMode();
    await expect(mod.initAcceptanceMode({ attempts: 1 })).resolves.toBe('FAILED');
    // `initializeAutonomousAgent()` refuses to start unless the resolved state is
    // exactly NORMAL (guarded in lib/autonomousAgent/index.ts, asserted below in
    // the bootstrap barrier). A malformed response leaves FAILED, so the loop and
    // both watchers cannot start.
    expect(mod.getAcceptanceModeState()).not.toBe('NORMAL');
    expect(mod.bootEffectsAllowed()).toBe(false);
  });

  it('a terminal FAILED never silently transitions to NORMAL', async () => {
    tauriInvoke.mockResolvedValue({ healthy: true });
    const mod = await freshAcceptanceMode();
    await expect(mod.initAcceptanceMode({ attempts: 1 })).resolves.toBe('FAILED');
    // A later valid native response must not reopen a terminal FAILED.
    tauriInvoke.mockResolvedValue({ active: false, mode: 'normal' });
    await expect(mod.initAcceptanceMode()).resolves.toBe('FAILED');
    expect(mod.getAcceptanceModeState()).toBe('FAILED');
    expect(mod.bootEffectsAllowed()).toBe(false);
    // The decision is terminal: the second call issues no further native read.
    expect(callsTo('acceptance_mode_status')).toHaveLength(1);
  });
});

describe('2b-3B0-N2B — the bootstrap barrier', () => {
  it('App.tsx gates every boot effect behind the resolved decision', () => {
    const app = readFileSync(join(RENDERER, 'App.tsx'), 'utf8');
    expect(app).toContain('useAcceptanceMode');
    expect(app).toContain('bootEffectsAllowed');
    const guards = app.match(/if \(!effectsAllowed\) return;/g) ?? [];
    expect(guards.length).toBeGreaterThanOrEqual(6);
    for (const svc of [
      'initializeAutonomousAgent',
      'autopilotService',
      'initializePlaybookEngine',
      'aiMonitor.start()',
      'initRendererToolBridge()',
      'hydrateAllDurableState()',
    ]) {
      expect(app).toContain(svc);
    }
    // Background manager components are not mounted until NORMAL resolves.
    expect(app).toContain('{effectsAllowed && <ReminderManager />}');
    expect(app).toContain('{effectsAllowed && <JobTracker />}');
  });

  it('the autonomous loop and watchers are held back outside NORMAL', () => {
    const idx = readFileSync(join(RENDERER, 'lib/autonomousAgent/index.ts'), 'utf8');
    expect(idx).toContain("getAcceptanceModeState() !== 'NORMAL'");
    expect(idx).toContain('return;');
  });

  it('the acceptance state machine never touches mutation authority', () => {
    const src = readFileSync(join(RENDERER, 'lib/acceptanceMode.ts'), 'utf8');
    for (const forbidden of [
      'checkWriteAuthority',
      'writeEnvelope',
      'writePredicate',
      'mutationAuthority',
      'toolExecutor',
      'wasApproved',
      'wasApplied',
    ]) {
      expect(src, forbidden).not.toContain(forbidden);
    }
  });

  it('the acceptance fixture is a separate file, never code inside ResultPanel', () => {
    // The REAL ResultPanel must stay free of any acceptance branching — the N3A
    // fixture wraps it from the outside.
    const rp = readFileSync(join(RENDERER, 'components/notebook/ResultPanel.tsx'), 'utf8');
    expect(rp.toLowerCase()).not.toContain('acceptance');
    expect(existsSync(join(RENDERER, 'lib/acceptanceFixture.ts'))).toBe(false);
    // The approved N3A fixture exists at its own path and imports the real panel.
    const fixturePath = join(RENDERER, 'components/acceptance/NativeDocumentAcceptanceFixture.tsx');
    expect(existsSync(fixturePath)).toBe(true);
    const fixture = readFileSync(fixturePath, 'utf8');
    expect(fixture).toContain("from '../notebook/ResultPanel'");
  });
});

// ── AiStatusDots provider-probe suppression ─────────────────────────────────

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) {
    await act(async () => root!.unmount());
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
});

async function settle() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mountStatusDots() {
  const storeMod = await import('../store/useAiSettingsStore');
  storeMod.useAiSettingsStore.getState().updateSettings({ aiProvider: 'openrouter' } as any);
  const { AiStatusDots } = await import('../components/ai/AiStatusDots');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(MemoryRouter, null, createElement(AiStatusDots)));
  });
  await settle();
}

describe('2b-3B0-N2B — the header never probes a provider out of turn', () => {
  it('does not probe before resolution', async () => {
    vi.resetModules();
    tauriInvoke.mockImplementation(() => new Promise(() => {})); // never resolves
    await mountStatusDots();
    expect(runCloudModelTest).not.toHaveBeenCalled();
    expect(healthCalls()).toHaveLength(0);
  });

  it('does not probe in acceptance mode', async () => {
    vi.resetModules();
    tauriInvoke.mockImplementation((cmd: string) =>
      Promise.resolve(
        cmd === 'acceptance_mode_status' ? { active: true, mode: 'acceptance' } : { healthy: true },
      ),
    );
    await mountStatusDots();
    expect(runCloudModelTest).not.toHaveBeenCalled();
    expect(healthCalls()).toHaveLength(0);
  });

  it('probes normally after NORMAL resolves (non-vacuity control)', async () => {
    vi.resetModules();
    tauriInvoke.mockImplementation((cmd: string) =>
      Promise.resolve(
        cmd === 'acceptance_mode_status' ? { active: false, mode: 'normal' } : { healthy: true },
      ),
    );
    await mountStatusDots();
    expect(runCloudModelTest).toHaveBeenCalledTimes(1);
    expect(healthCalls().length).toBeGreaterThan(0);
  });

  it('does not probe after a malformed status (fail closed)', async () => {
    vi.resetModules();
    // Every channel — including the acceptance status — returns an unrelated
    // health object, which is NOT a valid native status contract.
    tauriInvoke.mockImplementation(() => Promise.resolve({ healthy: true }));
    await mountStatusDots();
    expect(runCloudModelTest).not.toHaveBeenCalled();
    expect(healthCalls()).toHaveLength(0);
  });
});

// ── 2b-3B0-N3A — acceptance bootstrap barrier ────────────────────────────────

describe('2b-3B0-N3A — the acceptance fixture cannot start anything normal', () => {
  it('App renders ONLY the fixture for ACCEPTANCE and gates it after every hook', () => {
    const app = readFileSync(join(RENDERER, 'App.tsx'), 'utf8');
    expect(app).toContain("if (acceptanceMode === 'ACCEPTANCE')");
    expect(app).toContain("import('./components/acceptance/NativeDocumentAcceptanceFixture')");
    // The acceptance branch must come BEFORE the normal shell is returned.
    const branchIdx = app.indexOf("if (acceptanceMode === 'ACCEPTANCE')");
    const shellIdx = app.indexOf('<Router future=');
    expect(branchIdx).toBeGreaterThan(-1);
    expect(shellIdx).toBeGreaterThan(-1);
    expect(branchIdx).toBeLessThan(shellIdx);
  });

  it('the fixture is not reachable through a route, query param or stored flag', () => {
    const app = readFileSync(join(RENDERER, 'App.tsx'), 'utf8');
    expect(app).not.toMatch(/<Route[^>]*NativeDocumentAcceptanceFixture/);
    expect(app).not.toMatch(/searchParams[^\n]*acceptance/i);
    expect(app).not.toMatch(/localStorage[^\n]*acceptance/i);
  });

  it('the fixture imports no provider, watcher or autonomous subsystem', () => {
    const fixture = readFileSync(
      join(RENDERER, 'components/acceptance/NativeDocumentAcceptanceFixture.tsx'),
      'utf8'
    ).toLowerCase();
    for (const forbidden of [
      'openrouter',
      'gemini',
      'deepseek',
      'ollama',
      'autonomousagent',
      'inboxwatcher',
      'calendarwatcher',
    ]) {
      expect(fixture, forbidden).not.toContain(forbidden);
    }
  });
});
