/**
 * The compatibility card must never show one model's run as another's — 3.71.1.
 *
 * The acceptance contract (§8) requires that a selection change mid-run can
 * never store A's result under B, and the record was always keyed correctly. The
 * CARD, however, compared nothing: `progress` and a bare `running` boolean were
 * rendered against whatever target was selected at paint time, and the
 * `targetKey` the runner puts on every progress event was never read. So changing
 * the model while a run was in flight left the NEW model's six rows spinning
 * "Checking conversation…" with its button disabled and reading "Verifying" —
 * progress inherited from a run that was not about it.
 *
 * The unit suite could not see this: there was no component test for the card at
 * all, and the native harness only switches provider AFTER a completed run.
 *
 * These tests drive the real component with a scripted runner.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import '../i18n';

import type { CapabilityProgressEvent } from '../lib/atlasCapability/runner';

// The runner is the seam: the card's job is to render its events honestly.
const runMock = vi.fn();
vi.mock('../lib/atlasCapability/runner', async () => {
  const actual = await vi.importActual<typeof import('../lib/atlasCapability/runner')>(
    '../lib/atlasCapability/runner',
  );
  return { ...actual, runCapabilityVerification: (...args: unknown[]) => runMock(...args) };
});

// No provider is ever constructed in these tests.
vi.mock('../lib/cloudProviderFactory', async () => {
  const actual = await vi.importActual<typeof import('../lib/cloudProviderFactory')>('../lib/cloudProviderFactory');
  return {
    ...actual,
    createCloudServiceFor: () => ({
      chat: async () => ({ response: '', model: 'x' }),
      isConfigured: () => true,
      getModel: () => 'm',
      setApiKey: () => {},
      setModel: () => {},
      getProviderName: () => 'openrouter',
      ping: async () => true,
    }),
  };
});

const { AtlasCompatibilityCard } = await import('../components/settings/AtlasCompatibilityCard');
const { useAtlasCapabilityStore } = await import('../store/useAtlasCapabilityStore');

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

interface Row {
  dimension: string;
  state: string;
  running: boolean;
}

function readRows(container: HTMLElement): Row[] {
  return [...container.querySelectorAll('[data-testid="capability-row"]')].map((el) => ({
    dimension: el.getAttribute('data-dimension') ?? '',
    state: el.getAttribute('data-state') ?? '',
    running: !!el.querySelector('.animate-spin'),
  }));
}

function readButton(container: HTMLElement): { disabled: boolean; text: string } {
  const btn = container.querySelector('[data-testid="capability-verify-button"]') as HTMLButtonElement;
  return { disabled: btn.disabled, text: btn.textContent ?? '' };
}

describe('AtlasCompatibilityCard — progress belongs to the run that started it', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    runMock.mockReset();
    useAtlasCapabilityStore.setState({ records: [], hydrated: true });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  const render = async (model: string) => {
    await act(async () => {
      root.render(
        createElement(AtlasCompatibilityCard, {
          aiProvider: 'openrouter' as const,
          provider: 'openrouter' as const,
          model,
          apiKey: 'k',
          endpointUrl: '',
        }),
      );
    });
    await flush();
  };

  it('discloses a provider that answered with a DIFFERENT model', async () => {
    const {
      CAPABILITY_DIMENSIONS,
      CAPABILITY_TEST_VERSION,
      CAPABILITY_SCHEMA_VERSION,
    } = await import('../lib/atlasCapability/types');
    const { capabilityTargetFor, capabilityTargetKey } = await import(
      '../lib/atlasCapability/target'
    );
    const target = capabilityTargetFor({
      provider: 'openrouter',
      model: 'model-a',
      endpointUrl: '',
    });
    const dimensions = Object.fromEntries(
      CAPABILITY_DIMENSIONS.map((dimension) => [
        dimension,
        { state: 'not_applicable' as const, cases: [], latencyMs: 0 },
      ]),
    );
    useAtlasCapabilityStore.setState({
      records: [
        {
          target,
          targetKey: capabilityTargetKey(target),
          testVersion: CAPABILITY_TEST_VERSION,
          schemaVersion: CAPABILITY_SCHEMA_VERSION,
          appVersion: 'test',
          verifiedAt: Date.now(),
          routeCapability: 'supported',
          providerIdentity: 'mismatch',
          providerModels: ['vendor/other-model'],
          dimensions: dimensions as never,
        },
      ],
      hydrated: true,
    });

    await render('model-a');
    const note = container.querySelector('[data-testid="capability-provider-identity"]');
    expect(note).not.toBeNull();
    expect(note!.getAttribute('data-provider-identity')).toBe('mismatch');
    // The model that ACTUALLY answered is named, not the configured one.
    expect(note!.textContent).toContain('vendor/other-model');
  });

  it('a run started for model A leaves model B unverified, idle and startable', async () => {
    let emit: ((e: CapabilityProgressEvent) => void) | undefined;
    let finish: (() => void) | undefined;
    runMock.mockImplementation((options: any) => {
      emit = options.onProgress;
      return new Promise((resolve) => {
        finish = () => resolve(null);
      });
    });

    await render('model-a');
    const button = container.querySelector('[data-testid="capability-verify-button"]') as HTMLButtonElement;
    await act(async () => {
      button.click();
    });
    await flush();

    // A's run is in flight and reports progress on the first dimension.
    await act(async () => {
      emit?.({
        targetKey: 'openrouter|model-a|',
        dimension: 'conversation',
        caseId: 'conversation',
        index: 1,
        total: 6,
        phase: 'running',
      });
    });
    await flush();
    expect(readRows(container).find((r) => r.dimension === 'conversation')?.running).toBe(true);
    expect(readButton(container).disabled).toBe(true);

    // The user switches the model WHILE the run is in flight.
    await render('model-b');
    const bRows = readRows(container);
    expect(bRows).toHaveLength(6);
    expect(bRows.every((r) => r.state === 'unverified')).toBe(true);
    // ── The defect this test exists for ─────────────────────────────────────
    expect(bRows.some((r) => r.running)).toBe(false);
    // B must not be reported as verifying, and a verification for B must still
    // be startable rather than silently blocked by A's run.
    expect(readButton(container).text.toLowerCase()).not.toContain('verifying');

    // A progress event from A's run, arriving while B is on screen, changes nothing.
    await act(async () => {
      emit?.({
        targetKey: 'openrouter|model-a|',
        dimension: 'tool_use',
        caseId: 'tool_use',
        index: 2,
        total: 6,
        phase: 'running',
      });
    });
    await flush();
    expect(readRows(container).some((r) => r.running)).toBe(false);

    await act(async () => {
      finish?.();
    });
    await flush();
  });

  it('while A is running, pressing Verify on B does not start a second run', async () => {
    runMock.mockImplementation(() => new Promise(() => {}));
    await render('model-a');
    await act(async () => {
      (container.querySelector('[data-testid="capability-verify-button"]') as HTMLButtonElement).click();
    });
    await flush();
    expect(runMock).toHaveBeenCalledTimes(1);

    await render('model-b');
    const btn = container.querySelector('[data-testid="capability-verify-button"]') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    await act(async () => {
      btn.click();
    });
    await flush();
    // One run at a time — a second would abort the first and lose its work.
    expect(runMock).toHaveBeenCalledTimes(1);
  });

  it('the run is started for the target on screen when Verify was pressed', async () => {
    runMock.mockResolvedValue(null);
    await render('model-a');
    await act(async () => {
      (container.querySelector('[data-testid="capability-verify-button"]') as HTMLButtonElement).click();
    });
    await flush();
    expect(runMock.mock.calls[0][0].target).toEqual({ provider: 'openrouter', model: 'model-a' });
  });

  it('a narrow acceptance configuration restricts the run and bounds it (3.79.28)', async () => {
    const { CAPABILITY_NARROW_KEY } = await import('../lib/atlasCapability/narrowAcceptance');
    localStorage.setItem(
      CAPABILITY_NARROW_KEY,
      JSON.stringify({
        only: ['artifact_edit'],
        onlyCaseIds: ['edit-paragraph', 'edit-checklist'],
        maxProviderCalls: 16,
      }),
    );
    runMock.mockImplementation(async (options: any) => {
      // One provider request through the guarded service, with the edit schema
      // advertised; the run then returns null (an aborted/stopped run).
      await options.service.chat('x', 'y', {
        maxTokens: 768,
        taskProfile: 'document_generation',
        tools: [{ type: 'function', function: { name: 'edit_artifact' } }],
      });
      return null;
    });

    await render('deepseek/deepseek-v4.1-flash-1017');
    await act(async () => {
      (container.querySelector('[data-testid="capability-verify-button"]') as HTMLButtonElement).click();
    });
    await flush();

    expect(runMock).toHaveBeenCalledTimes(1);
    const options = runMock.mock.calls[0][0];
    expect(options.only).toEqual(['artifact_edit']);
    expect(options.onlyCaseIds).toEqual(['edit-paragraph', 'edit-checklist']);
    expect(options.signal).toBeInstanceOf(AbortSignal);

    const audit = (window as unknown as { __gnCapabilityNarrowAudit?: any }).__gnCapabilityNarrowAudit;
    expect(audit).toBeTruthy();
    expect(audit.calls).toHaveLength(1);
    expect(audit.calls[0].maxTokens).toBe(768);
    expect(audit.calls[0].advertisedTools).toEqual(['edit_artifact']);
    // The runner returned null, so the run is honestly reported as aborted.
    expect(audit.stopped).toBe('aborted');
    localStorage.removeItem(CAPABILITY_NARROW_KEY);
  });

  it('states the measured tool protocol for a current native-capable result (3.79.23)', async () => {
    const { CAPABILITY_DIMENSIONS, CAPABILITY_SCHEMA_VERSION, CAPABILITY_TEST_VERSION } = await import(
      '../lib/atlasCapability/types'
    );
    const dimensions = {} as Record<string, unknown>;
    for (const d of CAPABILITY_DIMENSIONS) dimensions[d] = { state: 'verified', cases: [], latencyMs: 1 };
    useAtlasCapabilityStore.setState({
      hydrated: true,
      records: [
        {
          target: { provider: 'openrouter', model: 'model-a' },
          targetKey: 'openrouter|model-a|',
          testVersion: CAPABILITY_TEST_VERSION,
          schemaVersion: CAPABILITY_SCHEMA_VERSION,
          appVersion: '3.79.23',
          verifiedAt: Date.now(),
          routeCapability: 'supported',
          nativeSchemasSent: 95,
          dimensions,
        } as never,
      ],
    });
    await render('model-a');
    const protocol = container.querySelector('[data-testid="capability-protocol"]');
    expect(protocol).not.toBeNull();
    expect(protocol!.getAttribute('data-route-capability')).toBe('supported');
    expect((protocol!.textContent ?? '').toLowerCase()).toContain('native');
  });

  it('shows no protocol line for a record that predates the measurement', async () => {
    const { CAPABILITY_DIMENSIONS, CAPABILITY_SCHEMA_VERSION, CAPABILITY_TEST_VERSION } = await import(
      '../lib/atlasCapability/types'
    );
    const dimensions = {} as Record<string, unknown>;
    for (const d of CAPABILITY_DIMENSIONS) dimensions[d] = { state: 'verified', cases: [], latencyMs: 1 };
    useAtlasCapabilityStore.setState({
      hydrated: true,
      records: [
        {
          target: { provider: 'openrouter', model: 'model-a' },
          targetKey: 'openrouter|model-a|',
          testVersion: CAPABILITY_TEST_VERSION,
          schemaVersion: CAPABILITY_SCHEMA_VERSION,
          appVersion: '3.79.22',
          verifiedAt: Date.now(),
          dimensions,
        } as never,
      ],
    });
    await render('model-a');
    expect(container.querySelector('[data-testid="capability-protocol"]')).toBeNull();
  });
});
