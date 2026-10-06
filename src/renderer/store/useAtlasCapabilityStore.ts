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
import { isCompleteRecord } from '../lib/atlasCapability/runner';
import {
  CAPABILITY_DIMENSIONS,
  CAPABILITY_SCHEMA_VERSION,
  CAPABILITY_TEST_VERSION,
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

function persist(records: CapabilityRecord[]): Promise<boolean> {
  return writeDurable(DURABLE_KEYS.capabilityResults, JSON.stringify({ records } satisfies PersistedShape));
}

export interface AtlasCapabilityState {
  records: CapabilityRecord[];
  hydrated: boolean;
  /** Pull the durable value into the cache and into the store, once. */
  hydrate: () => Promise<void>;
  /**
   * Insert or replace the record for its own targetKey; bounded LRU.
   *
   * Resolves to whether the DATABASE took the record. A run is only honestly
   * "last checked" once it is durable; the caller shows the difference.
   */
  upsertRecord: (record: CapabilityRecord) => Promise<boolean>;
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
    // A record with a dimension missing or non-terminal is not a completed run
    // and must never be stored: P3 of the acceptance contract. The runner cannot
    // produce one today, and this is the assertion that keeps that true.
    if (!isCompleteRecord(record)) {
      appLog('[AtlasCapability]', 'Refusing to store an incomplete capability record — nothing was written.');
      return Promise.resolve(false);
    }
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
      ...(stored.stage ? { stage: stored.stage } : {}),
      ...(stored.reason ? { reason: stored.reason } : {}),
    };
  }
  return out;
}

/**
 * Deliberately NOT provided: an "overall" capability state.
 *
 * The first cut exported `overallCapabilityState()` (worst-first) and
 * `unprovenDimensions()` (described in its own comment as "the guardrail
 * query"), plus a `capabilityStatusLine` locale string. Nothing in the app
 * called any of them, and the overall reducer returned `verified` when ONE
 * dimension had passed and the rest were unverified — the single misleading
 * summary this feature exists to avoid. Removed rather than left as a rounding
 * of six honest answers into one, and rather than left implying a guardrail
 * surface that does not exist. The card renders the six dimensions.
 */
