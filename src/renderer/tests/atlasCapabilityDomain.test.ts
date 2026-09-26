/**
 * Capability domain — identity, staleness and the honest snapshot.
 *
 * These are the rules that keep a verification result from becoming reusable
 * after a meaningful change, and they are pure: no IPC, no model, no clock.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  CAPABILITY_DIMENSIONS,
  CAPABILITY_SCHEMA_VERSION,
  CAPABILITY_TEST_VERSION,
  capabilityTargetKey,
  type CapabilityRecord,
} from '../lib/atlasCapability/types';
import {
  MAX_CAPABILITY_RECORDS,
  capabilitySnapshotFor,
  recordForTarget,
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

  /**
   * There is deliberately no "overall" reducer and no summary string. 3.71.0
   * exported `overallCapabilityState` (which returned `verified` when ONE
   * dimension had passed and the rest were unverified) and `unprovenDimensions`
   * ("the guardrail query"), plus a `capabilityStatusLine` locale key — none of
   * them reached by any production code. This asserts they stay gone, so a single
   * rounded answer cannot re-appear in front of six honest ones.
   */
  it('there is NO overall reducer and no status-line string to mislead with', async () => {
    const store = await import('../store/useAtlasCapabilityStore');
    expect('overallCapabilityState' in store).toBe(false);
    expect('unprovenDimensions' in store).toBe(false);
    const target = await import('../lib/atlasCapability/target');
    expect('currentCapabilityTarget' in target).toBe(false);
    const fs = await import('node:fs');
    for (const loc of ['en', 'is']) {
      const json = JSON.parse(fs.readFileSync(`src/renderer/i18n/locales/${loc}/settings.json`, 'utf8'));
      expect(json.capabilityStatusLine).toBeUndefined();
      // Every state and every failure code the card can render DOES have a string.
      for (const key of ['capabilityVerified', 'capabilityFailed', 'capabilityUnverified', 'capabilityStale', 'capabilityNotApplicable']) {
        expect(json[key], `${loc}:${key}`).toBeTruthy();
      }
    }
  });
});

/**
 * P3 of the acceptance contract: a partially completed run is NEVER stored.
 *
 * 3.71.0 shipped `isCompleteRecord` with a doc comment saying it was
 * "validation used by the store before persisting a run's record" — and no
 * caller. The guarantee rested on the runner happening to build all six
 * dimensions. It is enforced now.
 */
describe('a partial record is refused by the store, not merely unreachable', () => {
  beforeEach(() => {
    useAtlasCapabilityStore.getState().__setRecords([]);
  });

  it('a record missing a dimension is not stored', async () => {
    const partial = makeRecord();
    delete (partial.dimensions as Record<string, unknown>).artifact_edit;
    const ok = await useAtlasCapabilityStore.getState().upsertRecord(partial);
    expect(ok).toBe(false);
    expect(useAtlasCapabilityStore.getState().records).toHaveLength(0);
  });

  it('a record with a non-terminal dimension state is not stored', async () => {
    const partial = makeRecord();
    (partial.dimensions as Record<string, unknown>).canonical_read = {
      state: 'unverified',
      cases: [],
      latencyMs: 0,
    };
    const ok = await useAtlasCapabilityStore.getState().upsertRecord(partial);
    expect(ok).toBe(false);
    expect(useAtlasCapabilityStore.getState().records).toHaveLength(0);
  });

  it('a complete record IS stored', async () => {
    const ok = await useAtlasCapabilityStore.getState().upsertRecord(makeRecord());
    expect(ok).toBe(true);
    expect(useAtlasCapabilityStore.getState().records).toHaveLength(1);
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

/**
 * A result the DATABASE refused must not be reported as saved — 3.71.1.
 *
 * The builder found and fixed one half of this: `writeDurable` was
 * fire-and-forget, so a run's record could be lost when the app closed moments
 * later, and the store now awaits it. The other half survived: `writeDurable`
 * resolved IDENTICALLY whether the row landed or the backend threw, so the card
 * printed "Last checked <now>" from the in-memory store for a record a restart
 * would not find. It resolves to whether the value was persisted, and the card
 * says so when it was not.
 */
describe('a failed durable write is reported, not swallowed', () => {
  beforeEach(() => {
    useAtlasCapabilityStore.getState().__setRecords([]);
  });

  it('upsertRecord resolves FALSE when the database refuses the write', async () => {
    const { tauriAdapter } = await import('../lib/tauriAdapter');
    const spy = vi.spyOn(tauriAdapter, 'invoke').mockImplementation(async (channel: string) => {
      if (channel === 'appState:set') throw new Error('database is gone');
      return null as never;
    });
    try {
      const ok = await useAtlasCapabilityStore.getState().upsertRecord(makeRecord());
      expect(ok).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('and TRUE when it takes it', async () => {
    const { tauriAdapter } = await import('../lib/tauriAdapter');
    const spy = vi.spyOn(tauriAdapter, 'invoke').mockResolvedValue(null as never);
    try {
      expect(await useAtlasCapabilityStore.getState().upsertRecord(makeRecord())).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('the card renders the failure instead of a "last checked" date', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync('src/renderer/components/settings/AtlasCompatibilityCard.tsx', 'utf8');
    expect(src).toContain('const persisted = await upsertRecord(record)');
    expect(src).toContain('capabilityNotSaved');
    for (const loc of ['en', 'is']) {
      const json = JSON.parse(fs.readFileSync(`src/renderer/i18n/locales/${loc}/settings.json`, 'utf8'));
      expect(json.capabilityNotSaved, loc).toBeTruthy();
    }
  });
});
