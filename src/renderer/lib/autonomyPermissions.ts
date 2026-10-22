/**
 * Durable permission settings for background autonomy.
 *
 * `gunnars-ai-settings` lives in localStorage, which is per-install browser
 * storage: it is in no backup, survives no reinstall, and a restore onto a new
 * machine silently returns every permission to its default. That is tolerable
 * for a collapsed group; it is not tolerable for "may Atlas change my projects
 * without asking?" or "may it read my mail?".
 *
 * The permission-relevant subset is mirrored to `app_state` (and therefore the
 * backup) through `durableState`. The database wins on read — which is what
 * makes a restore work — and the current localStorage values are adopted into
 * the database on first run, so an upgrade does not lose the user's explicit
 * choices. `sanitizeAutonomySettings` is the one fail-closed validator: a
 * missing, corrupt or ambiguous value can turn monitoring OFF, never ON.
 */
import {
  DURABLE_KEYS,
  hydrateDurable,
  readDurable,
  writeDurable,
} from './durableState';
import {
  useAiSettingsStore,
  sanitizeAutonomySettings,
  type AiSettings,
} from '../store/useAiSettingsStore';
import { appError, appLog } from '../store/useLogStore';

const KEY = DURABLE_KEYS.autonomyPermissions;

export type AutonomyPermissionSnapshot = Pick<
  AiSettings,
  | 'aiTrustLevel'
  | 'autonomousAgentEnabled'
  | 'inboxWatchEnabled'
  | 'inboxWatchMinutes'
  | 'calendarWatchEnabled'
  | 'calendarWatchMinutes'
  | 'autonomousActionsPerHour'
  | 'autonomousActionsPerDay'
  | 'autonomousAutoResumeMinutes'
  | 'autonomousAgentEngine'
  | 'autonomousCloudUrgencyThreshold'
>;

const PERMISSION_FIELDS: ReadonlyArray<keyof AutonomyPermissionSnapshot> = [
  'aiTrustLevel',
  'autonomousAgentEnabled',
  'inboxWatchEnabled',
  'inboxWatchMinutes',
  'calendarWatchEnabled',
  'calendarWatchMinutes',
  'autonomousActionsPerHour',
  'autonomousActionsPerDay',
  'autonomousAutoResumeMinutes',
  'autonomousAgentEngine',
  'autonomousCloudUrgencyThreshold',
];

export function snapshotAutonomyPermissions(
  state: Partial<AiSettings>,
): AutonomyPermissionSnapshot {
  const source = sanitizeAutonomySettings(state);
  return {
    aiTrustLevel: source.aiTrustLevel,
    autonomousAgentEnabled: source.autonomousAgentEnabled,
    inboxWatchEnabled: source.inboxWatchEnabled,
    inboxWatchMinutes: source.inboxWatchMinutes,
    calendarWatchEnabled: source.calendarWatchEnabled,
    calendarWatchMinutes: source.calendarWatchMinutes,
    autonomousActionsPerHour: source.autonomousActionsPerHour,
    autonomousActionsPerDay: source.autonomousActionsPerDay,
    autonomousAutoResumeMinutes: source.autonomousAutoResumeMinutes,
    autonomousAgentEngine: source.autonomousAgentEngine,
    autonomousCloudUrgencyThreshold: source.autonomousCloudUrgencyThreshold,
  };
}

function snapshotsEqual(a: AutonomyPermissionSnapshot, b: AutonomyPermissionSnapshot): boolean {
  return PERMISSION_FIELDS.every((field) => a[field] === b[field]);
}

export function parseAutonomyPermissions(
  raw: string | null,
): { ok: true; values: Partial<AutonomyPermissionSnapshot> } | { ok: false; reason: string } {
  if (!raw) return { ok: false, reason: 'no stored permission record' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: 'the stored permission record is not valid JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'the stored permission record is not an object' };
  }
  const record = parsed as Record<string, unknown>;
  const recognised = PERMISSION_FIELDS.some((field) =>
    Object.prototype.hasOwnProperty.call(record, field),
  );
  if (!recognised) return { ok: false, reason: 'the stored permission record has no known fields' };
  return { ok: true, values: record as Partial<AutonomyPermissionSnapshot> };
}

let initPromise: Promise<boolean> | null = null;
let unsubscribe: (() => void) | null = null;

/**
 * Reconcile the durable record with the store, then keep writing changes.
 *
 * Returns false only when the reconciliation itself failed. The caller
 * (`initializeAutonomousAgent`) treats that as a refusal: an unreadable
 * permission record must not be replaced by "the defaults look fine".
 */
export function initializeAutonomyPermissionPersistence(): Promise<boolean> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      await hydrateDurable(KEY);
      const raw = readDurable(KEY);

      if (raw) {
        const parsed = parseAutonomyPermissions(raw);
        if (parsed.ok) {
          const current = useAiSettingsStore.getState();
          // Validate ONLY what the record states. An omitted permission field
          // must not inherit an ambient `true` from this machine's cache — a
          // partial record is not permission for a surface it never named.
          const explicit = snapshotAutonomyPermissions(
            sanitizeAutonomySettings(parsed.values),
          );
          useAiSettingsStore.getState().updateSettings({
            ...snapshotAutonomyPermissions(current),
            ...explicit,
          });
          appLog('[AutonomyPermissions]', 'Permission settings restored from the durable record');
        } else {
          // Corrupt/ambiguous: fail closed on every permission field. The
          // non-permission AI settings are untouched.
          const safe = sanitizeAutonomySettings({});
          useAiSettingsStore.getState().updateSettings(snapshotAutonomyPermissions(safe));
          appError('[AutonomyPermissions]', `Permission record rejected: ${parsed.reason}`);
        }
      } else {
        // Backward-compatible migration: adopt the explicit values currently in
        // localStorage. With the new defaults this is OFF/OFF/OFF unless the
        // user had deliberately turned something on.
        const snapshot = snapshotAutonomyPermissions(useAiSettingsStore.getState());
        await writeDurable(KEY, JSON.stringify(snapshot));
        appLog('[AutonomyPermissions]', 'Adopted current permission settings into the durable record');
      }

      if (!unsubscribe) {
        let last = snapshotAutonomyPermissions(useAiSettingsStore.getState());
        unsubscribe = useAiSettingsStore.subscribe((state) => {
          const next = snapshotAutonomyPermissions(state);
          if (snapshotsEqual(last, next)) return;
          last = next;
          void writeDurable(KEY, JSON.stringify(next));
        });
      }
      return true;
    } catch (e) {
      appError('[AutonomyPermissions]', 'Could not reconcile durable permission settings', {
        error: String(e),
      });
      return false;
    }
  })();

  return initPromise;
}

/** Test seam — resets the one-time reconciliation. */
export function __resetAutonomyPermissionPersistenceForTests(): void {
  initPromise = null;
  unsubscribe?.();
  unsubscribe = null;
}
