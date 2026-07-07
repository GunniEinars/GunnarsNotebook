import { describe, it, expect, beforeEach, vi } from 'vitest';

// Control cloud-configured state without touching the real provider singletons.
const h = vi.hoisted(() => ({ cloudConfigured: true }));
vi.mock('../lib/cloudProviderFactory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/cloudProviderFactory')>();
  return { ...actual, isAnyCloudConfigured: () => h.cloudConfigured };
});

import { useAiSettingsStore } from '../store/useAiSettingsStore';
import {
  autonomousUsesCloud,
  autonomousUsesCloudForUrgency,
} from '../lib/autonomousAgent/planningLayer';

function setEngine(
  engine: 'local' | 'cloud' | 'inherit',
  opts: { threshold?: number; aiProvider?: string } = {}
) {
  useAiSettingsStore.setState({
    autonomousAgentEngine: engine,
    autonomousCloudUrgencyThreshold: opts.threshold ?? 10,
    aiProvider: (opts.aiProvider ?? 'ollama') as any,
  });
}

describe('autonomousUsesCloudForUrgency — hybrid (b)', () => {
  beforeEach(() => {
    h.cloudConfigured = true;
  });

  it('local: escalates only at/above the threshold', () => {
    setEngine('local', { threshold: 10 });
    expect(autonomousUsesCloudForUrgency(9)).toBe(false); // routine → local
    expect(autonomousUsesCloudForUrgency(10)).toBe(true); // high-stakes → cloud
    expect(autonomousUsesCloudForUrgency(25)).toBe(true);
  });

  it('local: never escalates when no cloud provider is configured', () => {
    h.cloudConfigured = false;
    setEngine('local', { threshold: 10 });
    expect(autonomousUsesCloudForUrgency(50)).toBe(false);
  });

  it('local: a very high threshold behaves as pure local', () => {
    setEngine('local', { threshold: 99 });
    expect(autonomousUsesCloudForUrgency(30)).toBe(false);
  });

  it('local: respects a custom low threshold (eager escalation)', () => {
    setEngine('local', { threshold: 3 });
    expect(autonomousUsesCloudForUrgency(2)).toBe(false);
    expect(autonomousUsesCloudForUrgency(3)).toBe(true);
  });

  it('cloud: always cloud when configured, regardless of urgency', () => {
    setEngine('cloud');
    expect(autonomousUsesCloudForUrgency(0)).toBe(true);
    h.cloudConfigured = false;
    expect(autonomousUsesCloudForUrgency(0)).toBe(false);
  });

  it('inherit: follows the chat provider', () => {
    setEngine('inherit', { aiProvider: 'openrouter' });
    expect(autonomousUsesCloudForUrgency(0)).toBe(true);
    setEngine('inherit', { aiProvider: 'ollama' });
    expect(autonomousUsesCloudForUrgency(30)).toBe(false);
  });
});

describe('autonomousUsesCloud — base resolver (ollama-busy guard)', () => {
  beforeEach(() => {
    h.cloudConfigured = true;
  });

  it('treats local as local regardless of urgency (guard must not know urgency)', () => {
    setEngine('local', { threshold: 1 });
    expect(autonomousUsesCloud()).toBe(false);
  });

  it('cloud → cloud when configured', () => {
    setEngine('cloud');
    expect(autonomousUsesCloud()).toBe(true);
  });
});
