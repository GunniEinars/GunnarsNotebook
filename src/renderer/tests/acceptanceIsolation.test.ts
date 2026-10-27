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
// 2b-3B0-N3B-2B1A-R2 — a PASSTHROUGH mock. The real module is preserved so the
// cold-import regression below observes the REAL `initCloudServicesFromDB` /
// `setCachedCloudProvider` path (the `settings_get` a reintroduced controller
// init must trip). Only the provider-network seams the status-dot tests need are
// overridden.
vi.mock('../lib/cloudProviderFactory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/cloudProviderFactory')>();
  return {
    ...actual,
    getCloudService: () => ({ isConfigured: () => true, getProviderName: () => 'openrouter' }),
    getCloudServiceSync: () => ({ isConfigured: () => true, getProviderName: () => 'openrouter' }),
    getCachedCloudTestResult: () => null,
    isTestProviderOverrideActive: () => false,
    getTestProviderName: () => null,
    runCloudModelTest: () => runCloudModelTest(),
  };
});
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

// ── 2b-3B0-N3B-2B1A-R2 — cold module evaluation is inert ─────────────────────
//
// The four operational services below used to perform work at module
// evaluation (a `VectorStore` constructor load, an `AgentController` constructor
// init, a module-scope reporting load and a module-scope approval load). These
// tests import the REAL modules and observe the REAL native transport
// (`window.__TAURI__.core.invoke`) — nothing below mocks vectorStore / ragService
// / toolExecutor / agentController / reportingLayer / useAutonomousAgentStore
// away. This describe is ordered FIRST so no other describe's `vi.doMock` is in
// effect; the cloud seam mock is a passthrough that preserves the real
// `initCloudServicesFromDB` path.

/** The eight non-status commands R1 observed during a cold App import. */
const R1_FORBIDDEN_COMMANDS = [
  'embedding_get_all',
  'settings_get',
  'system_test_provider_config',
  'ollama_health_check',
  'ai_text_chat_blocking',
  'ai_performance_create',
  'agent_log_list',
  'agent_approval_list',
] as const;

async function flushMicrotasksAndTimers() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('2b-3B0-N3B-2B1A-R2 — cold module evaluation issues no operational IPC', () => {
  // This suite COLD-IMPORTS the real App.tsx graph. Its subject is "did the
  // import fire operational IPC?", not "how fast can 471 files transform under
  // a fully parallel unit run?" — measured at 30.2s in one run and 16s alone.
  // The default 30s ceiling made the correctness gate fail for machine load.
  it('A. importing the real App.tsx graph performs ZERO non-status IPC', async () => {
    vi.resetModules();
    tauriInvoke.mockReset();
    tauriInvoke.mockResolvedValue(null);

    await import('../App');
    await flushMicrotasksAndTimers();

    expect(healthCalls()).toHaveLength(0);
    for (const cmd of R1_FORBIDDEN_COMMANDS) {
      expect(callsTo(cmd), `cold App import fired ${cmd}`).toHaveLength(0);
    }
  });

  it('B. importing the real acceptance fixture proves import-reachability with ZERO operational IPC (never a real native Save click)', async () => {
    vi.resetModules();
    tauriInvoke.mockReset();
    tauriInvoke.mockResolvedValue(null);

    const fixture = await import('../components/acceptance/NativeDocumentAcceptanceFixture');
    await flushMicrotasksAndTimers();

    expect(typeof fixture.NativeDocumentAcceptanceFixture).toBe('function');
    // Import-reachability only: the fixture SOURCE imports the REAL ResultPanel,
    // and the real downstream modules (toolExecutor, vectorStore) evaluate cleanly
    // without issuing any operational IPC. This asserts the cold IMPORT — it does
    // NOT execute a real native Save click; the operator-driven OS Save dialog is
    // never opened by this test.
    const panelChain = await import('../lib/toolExecutor');
    const storeChain = await import('../lib/vectorStore');
    expect(typeof panelChain.toolExecutor).toBe('object');
    expect(typeof storeChain.vectorStore.ensureLoaded).toBe('function');

    const fixtureSrc = readFileSync(
      join(RENDERER, 'components/acceptance/NativeDocumentAcceptanceFixture.tsx'),
      'utf8',
    );
    expect(fixtureSrc).toContain("from '../notebook/ResultPanel'");

    expect(healthCalls()).toHaveLength(0);
    for (const cmd of R1_FORBIDDEN_COMMANDS) {
      expect(callsTo(cmd), `cold fixture import fired ${cmd}`).toHaveLength(0);
    }
  });
}, 120_000);

describe('2b-3B0-N3B-2B1A-R2 — deferred initializers are inert on import and single-flight on demand', () => {
  it('C1. vectorStore construction is inert; ensureLoaded is single-flight', async () => {
    vi.resetModules();
    tauriInvoke.mockReset();
    tauriInvoke.mockResolvedValue([]);

    const { vectorStore } = await import('../lib/vectorStore');
    await flushMicrotasksAndTimers();
    expect(callsTo('embedding_get_all'), 'constructor must not load').toHaveLength(0);

    await Promise.all([
      vectorStore.ensureLoaded(),
      vectorStore.ensureLoaded(),
      vectorStore.ensureLoaded(),
    ]);
    expect(callsTo('embedding_get_all'), 'concurrent first users share one load').toHaveLength(1);

    await vectorStore.ensureLoaded();
    expect(callsTo('embedding_get_all'), 'repeat init does not reload').toHaveLength(1);
  });

  it('C2. reportingLayer load is on-demand and single-flight', async () => {
    vi.resetModules();
    tauriInvoke.mockReset();
    tauriInvoke.mockResolvedValue([]);

    const reporting = await import('../lib/autonomousAgent/reportingLayer');
    await flushMicrotasksAndTimers();
    expect(callsTo('agent_log_list'), 'module evaluation must not load').toHaveLength(0);

    await Promise.all([reporting.ensureReportingLoaded(), reporting.ensureReportingLoaded()]);
    expect(callsTo('agent_log_list'), 'concurrent first users share one load').toHaveLength(1);

    await reporting.ensureReportingLoaded();
    expect(callsTo('agent_log_list'), 'repeat init does not reload').toHaveLength(1);
  });

  it('C3. autonomous-store approval load is on-demand and single-flight', async () => {
    vi.resetModules();
    tauriInvoke.mockReset();
    tauriInvoke.mockResolvedValue([]);

    const store = await import('../store/useAutonomousAgentStore');
    await flushMicrotasksAndTimers();
    expect(callsTo('agent_approval_list'), 'module evaluation must not load').toHaveLength(0);

    await Promise.all([
      store.ensureAutonomousApprovalsLoaded(),
      store.ensureAutonomousApprovalsLoaded(),
    ]);
    expect(callsTo('agent_approval_list'), 'concurrent first users share one load').toHaveLength(1);

    await store.ensureAutonomousApprovalsLoaded();
    expect(callsTo('agent_approval_list'), 'repeat init does not reload').toHaveLength(1);
  });

  it('C4. agentController construction is inert; ensureInitialized is single-flight', async () => {
    vi.resetModules();
    // Mock ONLY the Ollama transport edges so the controller init cannot reach a
    // real provider/socket; the provider-settings path stays real and observable.
    vi.doMock('../lib/ollamaService', () => ({
      ollamaService: {
        checkHealth: async () => ({ healthy: false, modelLoaded: false, availableModels: [] }),
        warmupEssentialModel: async () => true,
      },
    }));
    tauriInvoke.mockReset();
    tauriInvoke.mockResolvedValue(null);

    const { agentController } = await import('../lib/agentController');
    await flushMicrotasksAndTimers();
    expect(callsTo('settings_get'), 'construction must not initialize').toHaveLength(0);
    expect(callsTo('ollama_health_check'), 'construction must not probe').toHaveLength(0);

    await Promise.all([
      agentController.ensureInitialized(),
      agentController.ensureInitialized(),
      agentController.ensureInitialized(),
    ]);
    expect(callsTo('settings_get'), 'concurrent first users share one init').toHaveLength(1);

    await agentController.ensureInitialized();
    expect(callsTo('settings_get'), 'repeat init does not re-read settings').toHaveLength(1);

    agentController.destroy();
  });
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

// ── 2b-3B0-N3B-2B1A — the App shell contract (mounted behavior) ──────────────

/**
 * Observable behavior shared by the tests below. The ChatInterface stand-in
 * mirrors the REAL component's mount effects: it queries
 * `agentController.getServerStatus()` (an Ollama/model-health query) and hydrates
 * settings through `tauriAdapter.invoke('settings:get')`. A source assertion at
 * the end of this file pins that the real component still performs those calls,
 * so the stand-in cannot silently diverge from what it claims to model.
 */
const appShell = {
  chatMounts: 0,
  settingsGet: 0,
  healthQueries: 0,
  fixtureMounts: 0,
  boot: {} as Record<string, number>,
};
function resetAppShell() {
  appShell.chatMounts = 0;
  appShell.settingsGet = 0;
  appShell.healthQueries = 0;
  appShell.fixtureMounts = 0;
  appShell.boot = {};
}
function bump(name: string) {
  appShell.boot[name] = (appShell.boot[name] ?? 0) + 1;
}
function bootTotal(): number {
  return Object.values(appShell.boot).reduce((a, b) => a + b, 0);
}

/**
 * 2b-3B0-N3B-2B1A-R2 — the operational channels that must NEVER be touched
 * outside an authoritative NORMAL boot. Observed at the real transport boundary.
 */
function expectNoOperationalIpc() {
  for (const cmd of [
    'embedding_get_all',
    'settings_get',
    'system_test_provider_config',
    'ollama_health_check',
    'ai_text_chat_blocking',
    'ai_performance_create',
    'agent_log_list',
    'agent_approval_list',
    'knowledgebase_generate_document',
  ]) {
    expect(callsTo(cmd), cmd).toHaveLength(0);
  }
}

describe('2b-3B0-N3B-2B1A — the App shell mounts ONLY for a native NORMAL result', () => {
  let AppComp: any;
  let ToastProviderComp: any;

  async function setUpMocks() {
    vi.doMock('react-dnd', () => ({
      DndProvider: ({ children }: any) => children,
    }));
    vi.doMock('react-dnd-touch-backend', () => ({ TouchBackend: {} }));
    vi.doMock('../components/ThemeProvider', () => ({
      ThemeProvider: ({ children }: any) => children,
    }));
    vi.doMock('../components/ErrorBoundary', () => ({
      ErrorBoundary: ({ children }: any) => children,
    }));
    vi.doMock('../components/ui/confirm-dialog', () => ({ ConfirmDialog: () => null }));
    vi.doMock('../components/CommandPalette', () => ({ CommandPalette: () => null }));
    vi.doMock('../components/ReminderManager', () => ({ ReminderManager: () => null }));
    vi.doMock('../components/JobTracker', () => ({ JobTracker: () => null }));

    // The ChatInterface stand-in. It uses the REAL tauriAdapter so the settings
    // hydration it triggers is the genuine `settings_get` IPC channel.
    vi.doMock('../components/ai/ChatInterface', async () => {
      const React = await import('react');
      const { tauriAdapter } = await vi.importActual<any>('../lib/tauriAdapter');
      return {
        ChatInterface: () => {
          React.useEffect(() => {
            appShell.chatMounts += 1;
            appShell.healthQueries += 1;
            appShell.settingsGet += 1;
            void tauriAdapter.invoke('settings:get', undefined);
          }, []);
          return React.createElement('div', { 'data-testid': 'chat-interface' });
        },
      };
    });
    // Layout is the ONLY place the real app mounts ChatInterface, so the
    // stand-in renders it: a reintroduced shell would mount it here.
    vi.doMock('../components/layout/Layout', async () => {
      const React = await import('react');
      const { ChatInterface } = await import('../components/ai/ChatInterface');
      return {
        Layout: () =>
          React.createElement(
            'div',
            { 'data-testid': 'app-shell' },
            React.createElement(ChatInterface),
          ),
      };
    });
    vi.doMock('../components/acceptance/NativeDocumentAcceptanceFixture', async () => {
      const React = await import('react');
      return {
        NativeDocumentAcceptanceFixture: () => {
          appShell.fixtureMounts += 1;
          return React.createElement('div', { 'data-acceptance-fixture': 'active' });
        },
      };
    });

    vi.doMock('../lib/rendererToolBridge', () => ({
      initRendererToolBridge: () => bump('initRendererToolBridge'),
      shutdownRendererToolBridge: () => {},
    }));
    vi.doMock('../lib/artifacts/compatTelemetry', () => ({
      installArtifactStructureTelemetry: () => bump('compatTelemetry'),
    }));
    vi.doMock('../lib/artifacts/editDiagnostic', () => ({
      installArtifactEditDiagnostics: () => bump('editDiagnostic'),
    }));
    vi.doMock('../lib/artifacts/createDiagnostic', () => ({
      installArtifactCreateDiagnostics: () => bump('createDiagnostic'),
    }));
    vi.doMock('../lib/atlasCapability/diagnostics', () => ({
      installCapabilityDiagnostics: () => bump('capabilityDiagnostics'),
    }));
    vi.doMock('../lib/autonomousAgent/presenceTracking', () => ({
      initPresenceTracking: () => bump('initPresenceTracking'),
      shutdownPresenceTracking: () => {},
    }));
    vi.doMock('../lib/durableState', () => ({
      // App's autonomy-permission reconciliation imports the key names and the
      // read/write helpers; the mock must mirror the module it replaces rather
      // than only the one function this harness counts.
      DURABLE_KEYS: {
        decisionsActions: 'gunnars_notebook_decisions_actions',
        projectState: 'gunnars_notebook_projects',
        capabilityResults: 'gunnars_notebook_capability_results',
        autonomyPermissions: 'gunnars_notebook_autonomy_permissions',
      },
      readDurable: () => null,
      writeDurable: async () => true,
      hydrateDurable: async () => {},
      hydrateAllDurableState: () => bump('hydrateAllDurableState'),
    }));
    vi.doMock('../lib/ollamaService', () => ({
      ollamaService: {
        warmupEssentialModel: async () => {
          bump('warmupEssentialModel');
        },
      },
    }));
    vi.doMock('../lib/aiMonitor', () => ({
      aiMonitor: { start: () => bump('aiMonitor.start'), stop: () => {} },
    }));
    // The App boot effect's DEV / delayed dynamic imports pull heavy graphs
    // (seed data -> document indexer -> vector store IPC; autopilot; the loop).
    // They are NORMAL-only and irrelevant here; stubbing them keeps this file
    // isolated and stops pending imports at teardown.
    vi.doMock('../lib/sampleDataSeeder', () => ({ seedSampleData: () => {} }));
    vi.doMock('../lib/autopilotService', () => ({
      autopilotService: { start: () => {}, stop: () => {} },
    }));
    vi.doMock('../lib/autonomousAgent', () => ({ initializeAutonomousAgent: () => {} }));
    vi.doMock('../lib/autonomousAgent/AutonomousAgent', () => ({
      autonomousAgent: { stop: () => {} },
    }));
    // 2b-3B0-N3B-2B1A-R2 — the deferred operational initializers App now starts
    // in its NORMAL-only boot effect. They are observable counters here so the
    // mounted tests can prove WHEN they run (NORMAL only, exactly once) without
    // pulling the real provider/embedding IPC into the shell harness.
    vi.doMock('../lib/agentController', () => ({
      agentController: {
        ensureInitialized: async () => {
          bump('agentController.ensureInitialized');
        },
      },
    }));
    vi.doMock('../lib/vectorStore', () => ({
      vectorStore: {
        ensureLoaded: async () => {
          bump('vectorStore.ensureLoaded');
        },
      },
    }));
  }

  async function renderApp() {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(createElement(ToastProviderComp, null, createElement(AppComp)));
    });
    await settle();
    // A second settle after a real macrotask lets a lazily-imported fixture
    // resolve deterministically instead of racing Suspense.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    await settle();
  }

  /** Poll (bounded) for a lazily-mounted element, keeping the test alive until
   *  the Suspense boundary settles — even under a loaded worker. */
  async function waitForElement(selector: string, timeoutMs = 4000): Promise<Element | null> {
    const start = Date.now();
    let found = container?.querySelector(selector) ?? null;
    while (!found && Date.now() - start < timeoutMs) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      found = container?.querySelector(selector) ?? null;
    }
    return found;
  }

  /**
   * Pre-resolve the native acceptance state through the REAL module (same module
   * instance App will import, because the registry was reset in `beforeEach` and
   * is not reset again). This makes the NORMAL / ACCEPTANCE / FAILED mounts
   * deterministic: App reads an already-terminal state on its first render
   * instead of racing the status transport. UNRESOLVED and the delayed case are
   * deliberately driven live.
   */
  async function resolveMode(mode: 'normal' | 'acceptance' | 'failed-malformed' | 'failed-rejected') {
    if (mode === 'failed-rejected') {
      tauriInvoke.mockRejectedValue(new Error('ipc down'));
    } else if (mode === 'failed-malformed') {
      tauriInvoke.mockImplementation(() => Promise.resolve({ healthy: true }));
    } else if (mode === 'normal') {
      tauriInvoke.mockImplementation(() => Promise.resolve({ active: false, mode: 'normal' }));
    } else {
      tauriInvoke.mockImplementation(() => Promise.resolve({ active: true, mode: 'acceptance' }));
    }
    const mod = await import('../lib/acceptanceMode');
    await mod.initAcceptanceMode({ attempts: 1, retryDelayMs: 0 });
    return mod;
  }

  beforeEach(async () => {
    vi.resetModules();
    resetAppShell();
    tauriInvoke.mockReset();
    await setUpMocks();
    const toastMod = await import('../components/ui/toast');
    ToastProviderComp = toastMod.ToastProvider;
  });

  it('UNRESOLVED mounts no shell and starts no Ollama query, hydration or background effect', async () => {
    tauriInvoke.mockImplementation(() => new Promise(() => {})); // native status never resolves
    AppComp = (await import('../App')).default;
    await renderApp();

    expect(container!.querySelector('[data-startup-gate="unresolved"]')).toBeTruthy();
    expect(container!.querySelector('[data-testid="app-shell"]')).toBeNull();
    expect(container!.querySelector('[data-testid="chat-interface"]')).toBeNull();
    expect(appShell.chatMounts).toBe(0);
    expect(appShell.settingsGet).toBe(0);
    expect(appShell.healthQueries).toBe(0);
    expect(callsTo('settings_get')).toHaveLength(0);
    expect(healthCalls()).toHaveLength(0);
    expect(bootTotal()).toBe(0);
    expectNoOperationalIpc();
  });

  it('NORMAL mounts the ordinary shell and runs the boot effects (non-vacuity control)', async () => {
    await resolveMode('normal');
    AppComp = (await import('../App')).default;
    await renderApp();

    expect(container!.querySelector('[data-testid="app-shell"]')).toBeTruthy();
    expect(container!.querySelector('[data-testid="chat-interface"]')).toBeTruthy();
    expect(appShell.chatMounts).toBeGreaterThanOrEqual(1);
    expect(callsTo('settings_get').length).toBeGreaterThanOrEqual(1);

    for (const effect of [
      'warmupEssentialModel',
      'hydrateAllDurableState',
      'initRendererToolBridge',
      'initPresenceTracking',
      'aiMonitor.start',
    ]) {
      expect(appShell.boot[effect], effect).toBeGreaterThanOrEqual(1);
    }

    // 2b-3B0-N3B-2B1A-R2 — the deferred operational initializers run exactly ONCE
    // in NORMAL, and a repeat render must not start a second one.
    expect(appShell.boot['agentController.ensureInitialized']).toBe(1);
    expect(appShell.boot['vectorStore.ensureLoaded']).toBe(1);
  });

  it('ACCEPTANCE mounts only the fixture — no shell, no boot effects', async () => {
    await resolveMode('acceptance');
    AppComp = (await import('../App')).default;
    await renderApp();

    expect(await waitForElement('[data-acceptance-fixture="active"]')).toBeTruthy();
    expect(appShell.fixtureMounts).toBeGreaterThanOrEqual(1);
    expect(container!.querySelector('[data-testid="app-shell"]')).toBeNull();
    expect(container!.querySelector('[data-testid="chat-interface"]')).toBeNull();
    expect(appShell.chatMounts).toBe(0);
    expect(callsTo('settings_get')).toHaveLength(0);
    expect(healthCalls()).toHaveLength(0);
    expect(bootTotal()).toBe(0);
    expectNoOperationalIpc();
  });

  it('a malformed native status is FAILED: a failure surface, never the shell', async () => {
    const mode = await resolveMode('failed-malformed');
    expect(mode.getAcceptanceModeState()).toBe('FAILED');
    AppComp = (await import('../App')).default;
    await renderApp();

    expect(container!.querySelector('[data-startup-gate="failed"]')).toBeTruthy();
    expect(container!.querySelector('[data-testid="app-shell"]')).toBeNull();
    expect(appShell.chatMounts).toBe(0);
    expect(callsTo('settings_get')).toHaveLength(0);
    expect(healthCalls()).toHaveLength(0);
    expect(bootTotal()).toBe(0);
    expectNoOperationalIpc();
  });

  it('a rejected native status transport is FAILED: non-operational, no shell', async () => {
    const mode = await resolveMode('failed-rejected');
    expect(mode.getAcceptanceModeState()).toBe('FAILED');
    AppComp = (await import('../App')).default;
    await renderApp();

    expect(container!.querySelector('[data-startup-gate="failed"]')).toBeTruthy();
    expect(container!.querySelector('[data-testid="app-shell"]')).toBeNull();
    expect(appShell.chatMounts).toBe(0);
    expect(healthCalls()).toHaveLength(0);
    expect(bootTotal()).toBe(0);
    expectNoOperationalIpc();
  });

  it('a delayed NORMAL resolution never mounts the shell before it resolves', async () => {
    tauriInvoke.mockImplementation((cmd: string) =>
      cmd === 'acceptance_mode_status'
        ? new Promise((resolve) => setTimeout(() => resolve({ active: false, mode: 'normal' }), 60))
        : Promise.resolve(null),
    );
    AppComp = (await import('../App')).default;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(createElement(ToastProviderComp, null, createElement(AppComp)));
      await Promise.resolve();
    });
    // Still unresolved: no shell, no ChatInterface, no hydration, no fixture.
    expect(container.querySelector('[data-testid="app-shell"]')).toBeNull();
    expect(container.querySelector('[data-acceptance-fixture]')).toBeNull();
    expect(appShell.chatMounts).toBe(0);
    expect(callsTo('settings_get')).toHaveLength(0);
    expect(healthCalls()).toHaveLength(0);

    expect(await waitForElement('[data-testid="app-shell"]')).toBeTruthy();
    expect(appShell.chatMounts).toBeGreaterThanOrEqual(1);
  });

  it('no renderer-controlled value can activate acceptance or bypass the gate', async () => {
    await resolveMode('normal');
    localStorage.setItem('acceptance', '1');
    localStorage.setItem('gn-acceptance', 'active');
    window.location.hash = '#/acceptance';
    AppComp = (await import('../App')).default;
    await renderApp();

    // NORMAL is the native authority: the ordinary shell mounts and the fixture
    // NEVER does, whatever the renderer-local values say.
    expect(container!.querySelector('[data-acceptance-fixture]')).toBeNull();
    expect(container!.querySelector('[data-testid="app-shell"]')).toBeTruthy();
    localStorage.clear();
    window.location.hash = '';
  });

  it('React StrictMode does not leak a deferred operational IPC', async () => {
    await resolveMode('normal');
    const React = await import('react');
    AppComp = (await import('../App')).default;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        createElement(
          React.StrictMode,
          null,
          createElement(ToastProviderComp, null, createElement(AppComp)),
        ),
      );
    });
    await settle();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    await settle();

    expect(container!.querySelector('[data-testid="app-shell"]')).toBeTruthy();
    // A StrictMode remount re-runs the boot effect, but it must never reach a
    // provider/model/embedding transport: no embeddings load, no provider probe,
    // no warm-up. (The reporting/approval reads ARE NORMAL-legal and are expected
    // here; the idempotence of every deferred initializer is proven in C1–C4.)
    for (const cmd of [
      'embedding_get_all',
      'system_test_provider_config',
      'ai_text_chat_blocking',
      'ai_performance_create',
    ]) {
      expect(callsTo(cmd), cmd).toHaveLength(0);
    }
    // The deferred init is invoked at most once per StrictMode double-mount —
    // never an unbounded repeat.
    expect(appShell.boot['agentController.ensureInitialized'] ?? 0).toBeLessThanOrEqual(2);
    expect(appShell.boot['vectorStore.ensureLoaded'] ?? 0).toBeLessThanOrEqual(2);
  });

  it('2b-3B0-N3B-2B2C-R1 — a torn-down NORMAL boot cannot run a deferred initializer', async () => {
    // Deterministic reproduction of the intermittent acceptance-isolation race.
    //
    // The NORMAL boot effect schedules a fire-and-forget
    // `import('../store/useAutonomousAgentStore').then(ensureAutonomousApprovalsLoaded)`.
    // If the effect is torn down (unmount, or `effectsAllowed` leaves NORMAL)
    // BEFORE that import resolves, the stale continuation used to run anyway and
    // issue `agent_approval_list` — landing inside whatever test/bootstrap owns
    // the transport by then (an ACCEPTANCE assertion, most visibly).
    //
    // The store import is deliberately deferred here so the continuation is
    // provably still pending at teardown: exactly the ordering a loaded worker
    // produces intermittently. A correctly lifecycle-bound initializer must not
    // run once its effect has been cleaned up.
    const approvalsSpy = vi.fn(async () => {});
    vi.doMock('../store/useAutonomousAgentStore', async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return { ensureAutonomousApprovalsLoaded: approvalsSpy, useAutonomousAgentStore: {} };
    });

    try {
      await resolveMode('normal');
      AppComp = (await import('../App')).default;

      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
      await act(async () => {
        root!.render(createElement(ToastProviderComp, null, createElement(AppComp)));
      });
      // The effect has scheduled the deferred import; tear the effect down before
      // it can resolve.
      await act(async () => {
        root!.unmount();
      });
      root = null;

      // Simulate the next test/bootstrap resetting the transport, then let the
      // deferred import resolve and its continuation run.
      tauriInvoke.mockReset();
      tauriInvoke.mockResolvedValue(null);
      await new Promise((resolve) => setTimeout(resolve, 400));
      await flushMicrotasksAndTimers();

      expect(
        approvalsSpy,
        'a torn-down NORMAL boot ran the deferred approval initializer',
      ).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock('../store/useAutonomousAgentStore');
    }
  });
});

describe('2b-3B0-N3B-2B1A — the guard is source-ordered and the stand-in is faithful', () => {
  it('App returns the non-operational gate BEFORE any shell element is created', () => {
    const app = readFileSync(join(RENDERER, 'App.tsx'), 'utf8');
    expect(app).toContain('StartupGateSurface');
    const acceptIdx = app.indexOf("if (acceptanceMode === 'ACCEPTANCE')");
    // The unique gate RETURN (not the per-effect `if (!effectsAllowed) return;`
    // guards, which appear earlier).
    const gateIdx = app.indexOf('return <StartupGateSurface');
    const routerIdx = app.indexOf('<Router future=');
    expect(acceptIdx).toBeGreaterThan(-1);
    expect(gateIdx).toBeGreaterThan(acceptIdx);
    expect(routerIdx).toBeGreaterThan(gateIdx);
    // The correction must be a real early return, not a CSS hide.
    expect(app).toMatch(/if \(!effectsAllowed\) \{\s*return <StartupGateSurface/);
  });

  it('the real ChatInterface still performs the two mount effects the stand-in mirrors', () => {
    const ci = readFileSync(join(RENDERER, 'components/ai/ChatInterface.tsx'), 'utf8');
    expect(ci).toContain('getServerStatus');
    expect(ci).toMatch(/settings:get/);
  });

  it('Layout is the only mounter of ChatInterface (why the mock Layout must render it)', () => {
    const layout = readFileSync(join(RENDERER, 'components/layout/Layout.tsx'), 'utf8');
    expect(layout).toContain('<ChatInterface');
  });

  it('2b-3B0-N3B-2B2C-R1 — every deferred boot initializer is lifecycle-guarded', () => {
    // The behavioural regression above proves the store path. This source
    // contract keeps the OTHER deferred initializer (reporting) from being
    // silently left unguarded, and pins that the guard is a lifecycle check —
    // not a timeout, ordering dependency or relaxed assertion.
    const app = readFileSync(join(RENDERER, 'App.tsx'), 'utf8');
    expect(app).toContain('let cancelled = false;');
    expect(app).toContain('cancelled = true;');
    expect(app).toContain(
      'const deferredAllowed = () => !cancelled && bootEffectsAllowed(getAcceptanceModeState());',
    );
    // Both continuations must consult the guard BEFORE invoking their loader.
    expect(app).toMatch(/ensureReportingLoaded[\s\S]{0,200}deferredAllowed\(\)/);
    expect(app).toMatch(/ensureAutonomousApprovalsLoaded[\s\S]{0,200}deferredAllowed\(\)/);
  });
});
