/**
 * Capability records store — persistence, staleness and the honest snapshot.
 *
 * The database is the durable home (`app_state` through `durableState`), so a
 * verification result survives a restore and travels with a backup like every
 * other record. localStorage is only the synchronous cache `durableState`
 * maintains; nothing here reads or writes it directly.
 *
 * The one rule this store exists to enforce: a record is reusable ONLY for the
 * exact target and the current `CAPABILITY_TEST_VERSION` +
 * `CAPABILITY_SCHEMA_VERSION`. Anything else is `unverified` (no record) or
 * `stale` (record present, evidence no longer reliable) — never quietly shown
 * as verified.
 */

import { create } from 'zustand';
import { DURABLE_KEYS, hydrateDurable, readDurable, writeDurable } from '../lib/durableState';
import { appLog } from './useLogStore';
import {
  CAPABILITY_DIMENSIONS,
  CAPABILITY_SCHEMA_VERSION,
  CAPABILITY_TEST_VERSION,
  type CapabilityDimension,
  type CapabilityRecord,
  type CapabilitySnapshot,
  type CapabilityTarget,
  type CapabilityState,
} from '../lib/atlasCapability/types';

/** How many targets are remembered. Oldest-by-verifiedAt are dropped first. */
export const MAX_CAPABILITY_RECORDS = 12;

interface PersistedShape {
  records: CapabilityRecord[];
}

function parseRecords(raw: string | null): CapabilityRecord[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as PersistedShape;
    if (!parsed || !Array.isArray(parsed.records)) return [];
    return parsed.records.filter(
      (r): r is CapabilityRecord =>
        !!r && typeof r === 'object' && typeof r.targetKey === 'string' && !!r.dimensions,
    );
  } catch (error) {
    appLog('[AtlasCapability]', `Could not parse stored capability records: ${String(error)}`);
    return [];
  }
}

function persist(records: CapabilityRecord[]): Promise<void> {
  return writeDurable(DURABLE_KEYS.capabilityResults, JSON.stringify({ records } satisfies PersistedShape));
}

export interface AtlasCapabilityState {
  records: CapabilityRecord[];
  hydrated: boolean;
  /** Pull the durable value into the cache and into the store, once. */
  hydrate: () => Promise<void>;
  /** Insert or replace the record for its own targetKey; bounded LRU. */
  upsertRecord: (record: CapabilityRecord) => Promise<void>;
  /** Test seam. */
  __setRecords: (records: CapabilityRecord[]) => void;
}

export const useAtlasCapabilityStore = create<AtlasCapabilityState>((set, get) => ({
  records: [],
  hydrated: false,

  hydrate: async () => {
    if (get().hydrated) return;
    try {
      await hydrateDurable(DURABLE_KEYS.capabilityResults);
    } catch {
      // hydrateDurable already reports; fall through to whatever the cache holds.
    }
    set({ records: parseRecords(readDurable(DURABLE_KEYS.capabilityResults)), hydrated: true });
  },

  upsertRecord: (record) => {
    const next = [record, ...get().records.filter((r) => r.targetKey !== record.targetKey)]
      .sort((a, b) => b.verifiedAt - a.verifiedAt)
      .slice(0, MAX_CAPABILITY_RECORDS);
    set({ records: next });
    // The returned promise resolves after the database has the value, so the
    // caller can report "verified" only once the record is actually durable —
    // the native acceptance found that a fire-and-forget write could be lost
    // when the app closed moments after a run.
    return persist(next);
  },

  __setRecords: (records) => set({ records }),
}));

/** The stored record for a target, if any — exact identity match only. */
export function recordForTarget(
  records: readonly CapabilityRecord[],
  target: CapabilityTarget,
): CapabilityRecord | null {
  const key = target.provider + '|' + target.model.trim() + '|' + (target.scope ?? '');
  return records.find((r) => r.targetKey === key) ?? null;
}

/**
 * The honest picture for a target: every dimension, always present, with
 * `stale` replacing any stored state whose evidence no longer applies.
 */
export function capabilitySnapshotFor(
  records: readonly CapabilityRecord[],
  target: CapabilityTarget,
  versions: { testVersion?: number; schemaVersion?: number } = {},
): CapabilitySnapshot {
  const testVersion = versions.testVersion ?? CAPABILITY_TEST_VERSION;
  const schemaVersion = versions.schemaVersion ?? CAPABILITY_SCHEMA_VERSION;
  const record = recordForTarget(records, target);

  const unverified = (): CapabilitySnapshot => {
    const out = {} as CapabilitySnapshot;
    for (const dimension of CAPABILITY_DIMENSIONS) {
      out[dimension] = { dimension, state: 'unverified' as CapabilityState };
    }
    return out;
  };

  if (!record) return unverified();

  const stale = record.testVersion !== testVersion || record.schemaVersion !== schemaVersion;
  const out = {} as CapabilitySnapshot;
  for (const dimension of CAPABILITY_DIMENSIONS) {
    const stored = record.dimensions?.[dimension];
    if (stale) {
      out[dimension] = { dimension, state: 'stale' };
      continue;
    }
    if (!stored) {
      out[dimension] = { dimension, state: 'unverified' };
      continue;
    }
    out[dimension] = {
      dimension,
      state: stored.state,
      ...(stored.code ? { code: stored.code } : {}),
      ...(stored.reason ? { reason: stored.reason } : {}),
    };
  }
  return out;
}

/** Overall state for a compact status line: worst-first. */
export function overallCapabilityState(snapshot: CapabilitySnapshot): CapabilityState {
  const states = CAPABILITY_DIMENSIONS.map((d) => snapshot[d].state);
  if (states.every((s) => s === 'unverified')) return 'unverified';
  if (states.includes('failed')) return 'failed';
  if (states.includes('stale')) return 'stale';
  if (states.includes('verified')) return 'verified';
  return 'unverified';
}

/** Dimensions whose state is neither verified nor not-applicable — the guardrail query. */
export function unprovenDimensions(snapshot: CapabilitySnapshot): CapabilityDimension[] {
  return CAPABILITY_DIMENSIONS.filter((d) => {
    const state = snapshot[d].state;
    return state !== 'verified' && state !== 'not_applicable';
  });
}
