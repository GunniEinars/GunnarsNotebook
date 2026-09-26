/**
 * Capability domain — identity, staleness and the honest snapshot.
 *
 * These are the rules that keep a verification result from becoming reusable
 * after a meaningful change, and they are pure: no IPC, no model, no clock.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  CAPABILITY_DIMENSIONS,
  CAPABILITY_SCHEMA_VERSION,
  CAPABILITY_TEST_VERSION,
  capabilityTargetKey,
  type CapabilityDimension,
  type CapabilityRecord,
} from '../lib/atlasCapability/types';
import {
  MAX_CAPABILITY_RECORDS,
  capabilitySnapshotFor,
  overallCapabilityState,
  recordForTarget,
  unprovenDimensions,
  useAtlasCapabilityStore,
} from '../store/useAtlasCapabilityStore';
import { capabilityTargetFor, sanitiseEndpointScope } from '../lib/atlasCapability/target';

function makeRecord(overrides: Partial<CapabilityRecord> = {}): CapabilityRecord {
  const dimensions = {} as CapabilityRecord['dimensions'];
  for (const dimension of CAPABILITY_DIMENSIONS) {
    dimensions[dimension] = { state: 'verified', cases: [], latencyMs: 1 };
  }
  const target = overrides.target ?? { provider: 'openrouter', model: 'm' };
  return {
    target,
    targetKey: capabilityTargetKey(target),
    testVersion: CAPABILITY_TEST_VERSION,
    schemaVersion: CAPABILITY_SCHEMA_VERSION,
    appVersion: '3.71.0',
    verifiedAt: 1_760_000_000_000,
    dimensions,
    ...overrides,
  };
}

describe('capability target identity', () => {
  it('a different model is a different target', () => {
    const a = capabilityTargetKey({ provider: 'openrouter', model: 'model-a' });
    const b = capabilityTargetKey({ provider: 'openrouter', model: 'model-b' });
    const c = capabilityTargetKey({ provider: 'gemini', model: 'model-a' });
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });

  it('trims the model but keeps the endpoint scope separate', () => {
    expect(capabilityTargetKey({ provider: 'openrouter', model: '  m  ' })).toBe('openrouter|m|');
    const scoped = capabilityTargetFor({
      provider: 'openai-compatible',
      model: 'gpt-4o',
      endpointUrl: 'https://api.example.com/v1',
    });
    expect(scoped.scope).toBe('https://api.example.com/v1');
    expect(capabilityTargetKey(scoped)).toBe('openai-compatible|gpt-4o|https://api.example.com/v1');
  });

  it('NEVER stores a credential: userinfo, query and fragment are dropped', () => {
    expect(sanitiseEndpointScope('https://user:secret@api.example.com/v1?key=SECRET#frag')).toBe(
      'https://api.example.com/v1',
    );
    // An unparseable URL yields NO scope — the raw string never survives.
    expect(sanitiseEndpointScope('not a url with sk-abc123')).toBeUndefined();
    expect(capabilityTargetFor({ provider: 'openai-compatible', model: 'x', endpointUrl: 'nonsense' }).scope).toBeUndefined();
  });
});

describe('capability snapshot — fail-honest states', () => {
  const target = { provider: 'openrouter' as const, model: 'm' };

  it('no record at all reads unverified on every dimension', () => {
    const snapshot = capabilitySnapshotFor([], target);
    for (const dimension of CAPABILITY_DIMENSIONS) {
      expect(snapshot[dimension].state).toBe('unverified');
    }
  });

  it('a record for a DIFFERENT model never leaks onto this one', () => {
    const records = [makeRecord({ target: { provider: 'openrouter', model: 'other' } })];
    const snapshot = capabilitySnapshotFor(records, target);
    expect(snapshot.conversation.state).toBe('unverified');
  });

  it('a version mismatch is STALE, never verified — and the record is kept', () => {
    const records = [makeRecord({ testVersion: CAPABILITY_TEST_VERSION + 1 })];
    const snapshot = capabilitySnapshotFor(records, target);
    for (const dimension of CAPABILITY_DIMENSIONS) {
      expect(snapshot[dimension].state).toBe('stale');
    }
    expect(recordForTarget(records, target)).not.toBeNull();
  });

  it('a matching record surfaces each dimension state and code', () => {
    const dimensions = {} as CapabilityRecord['dimensions'];
    for (const dimension of CAPABILITY_DIMENSIONS) {
      dimensions[dimension] = { state: 'verified', cases: [], latencyMs: 1 };
    }
    dimensions.artifact_edit = { state: 'failed', code: 'edit_not_applied', cases: [], latencyMs: 5 };
    dimensions.artifact_create = { state: 'not_applicable', reason: 'not_offered_to_local', cases: [], latencyMs: 0 };
    const snapshot = capabilitySnapshotFor([makeRecord({ dimensions })], target);
    expect(snapshot.conversation.state).toBe('verified');
    expect(snapshot.artifact_edit).toMatchObject({ state: 'failed', code: 'edit_not_applied' });
    expect(snapshot.artifact_create).toMatchObject({ state: 'not_applicable', reason: 'not_offered_to_local' });
  });

  it('overall state is worst-first and honest about partial runs', () => {
    const dimensions = {} as CapabilityRecord['dimensions'];
    for (const dimension of CAPABILITY_DIMENSIONS) {
      dimensions[dimension] = { state: 'verified', cases: [], latencyMs: 1 };
    }
    expect(overallCapabilityState(capabilitySnapshotFor([makeRecord({ dimensions })], target))).toBe('verified');

    dimensions.canonical_read = { state: 'failed', code: 'wrong_tool', cases: [], latencyMs: 1 };
    expect(overallCapabilityState(capabilitySnapshotFor([makeRecord({ dimensions })], target))).toBe('failed');

    const stale = capabilitySnapshotFor([makeRecord({ schemaVersion: CAPABILITY_SCHEMA_VERSION + 1 })], target);
    expect(overallCapabilityState(stale)).toBe('stale');
  });

  it('unprovenDimensions is the guardrail query — not_applicable is not unproven', () => {
    const dimensions = {} as CapabilityRecord['dimensions'];
    for (const dimension of CAPABILITY_DIMENSIONS) {
      dimensions[dimension] = { state: 'verified', cases: [], latencyMs: 1 };
    }
    dimensions.artifact_create = { state: 'not_applicable', reason: 'not_offered_to_local', cases: [], latencyMs: 0 };
    dimensions.artifact_edit = { state: 'failed', code: 'tool_not_called', cases: [], latencyMs: 1 };
    const snapshot = capabilitySnapshotFor([makeRecord({ dimensions })], target);
    const unproven: CapabilityDimension[] = unprovenDimensions(snapshot);
    expect(unproven).toEqual(['artifact_edit']);
  });
});

describe('capability record store', () => {
  beforeEach(() => {
    useAtlasCapabilityStore.getState().__setRecords([]);
  });

  it('upsert replaces by target and keeps the newest first', () => {
    const store = useAtlasCapabilityStore.getState();
    const first = makeRecord({ verifiedAt: 1000 });
    store.upsertRecord(first);
    store.upsertRecord(makeRecord({ verifiedAt: 2000 }));
    const records = useAtlasCapabilityStore.getState().records;
    expect(records).toHaveLength(1);
    expect(records[0].verifiedAt).toBe(2000);
  });

  it('is bounded — an old result from a distant target cannot grow the store forever', () => {
    const store = useAtlasCapabilityStore.getState();
    for (let i = 0; i < MAX_CAPABILITY_RECORDS + 4; i++) {
      store.upsertRecord(
        makeRecord({
          target: { provider: 'openrouter', model: `model-${i}` },
          verifiedAt: 1000 + i,
        }),
      );
    }
    const records = useAtlasCapabilityStore.getState().records;
    expect(records.length).toBe(MAX_CAPABILITY_RECORDS);
    // The newest survives; the oldest is gone.
    expect(records[0].target.model).toBe(`model-${MAX_CAPABILITY_RECORDS + 3}`);
    expect(records.some((r) => r.target.model === 'model-0')).toBe(false);
  });
});
