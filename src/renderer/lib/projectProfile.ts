/**
 * The durable, per-project facts Atlas should never have to re-derive.
 *
 * Atlas's autonomous loop runs the same static CONSTRUCTION PRIORITY ORDER on
 * every project — it has no way to know Project A is a fixed-price ÍST 35 job
 * with a demanding client (watch cost variance closely) while Project B is a
 * slow internal job. Minni (`atlas_memory`) looks like the answer but isn't:
 * it's a recency-decayed, portfolio-ranked log of what Atlas has already DONE,
 * not a stable record of what kind of project this IS.
 *
 * This profile is the opposite of Minni on every axis that matters here: it
 * never decays, never competes with other projects for a ranked slot, and is
 * guaranteed-injected into every planning cycle for its own project. Stored as
 * a `profile` sub-object inside the existing `projects.metadata` JSON column
 * (already round-trips generically through project:get/project:update) —
 * deliberately no new table, no schema migration.
 */

export interface ProjectOperatingProfile {
  contractType?: string;
  clientDisposition?: string;
  currentPhase?: string;
  priorityNotes?: string;
  updatedAt?: number;
  updatedBy?: 'manual' | 'atlas';
}

/** Keeps the per-cycle prompt addition small and predictable. */
export const PROFILE_FIELD_MAX = {
  contractType: 120,
  clientDisposition: 200,
  currentPhase: 80,
  priorityNotes: 500,
} as const;

type ProfileTextField = 'contractType' | 'clientDisposition' | 'currentPhase' | 'priorityNotes';
const TEXT_FIELDS: ProfileTextField[] = ['contractType', 'clientDisposition', 'currentPhase', 'priorityNotes'];

function cleanField(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > max ? trimmed.slice(0, max).trimEnd() : trimmed;
}

/** Reads `metadata.profile` defensively — a malformed or absent blob is `null`, never a throw. */
export function getProjectProfile(
  project: { metadata?: Record<string, unknown> | null } | null | undefined
): ProjectOperatingProfile | null {
  const raw = project?.metadata?.profile;
  if (!raw || typeof raw !== 'object') return null;

  const profile: ProjectOperatingProfile = {};
  for (const field of TEXT_FIELDS) {
    const cleaned = cleanField((raw as Record<string, unknown>)[field], PROFILE_FIELD_MAX[field]);
    if (cleaned) profile[field] = cleaned;
  }
  const updatedAt = (raw as Record<string, unknown>).updatedAt;
  if (typeof updatedAt === 'number') profile.updatedAt = updatedAt;
  const updatedBy = (raw as Record<string, unknown>).updatedBy;
  if (updatedBy === 'manual' || updatedBy === 'atlas') profile.updatedBy = updatedBy;

  return isProfileEmpty(profile) ? null : profile;
}

export function isProfileEmpty(profile: ProjectOperatingProfile | null | undefined): boolean {
  if (!profile) return true;
  return TEXT_FIELDS.every((f) => !profile[f]);
}

/**
 * The one place that knows how to merge into `metadata.profile` without
 * clobbering unrelated metadata keys (e.g. `attachedFolder`) — `project:update`
 * replaces the whole `metadata` value if the key is present at all, so every
 * caller must read-merge-write the full object, never just the profile.
 * Used by both the `update_project_profile` tool and the UI save handler.
 */
export function mergeProjectProfile(
  currentMetadata: Record<string, unknown> | null | undefined,
  updates: Partial<Record<ProfileTextField, string | null | undefined>>,
  updatedBy: 'manual' | 'atlas'
): Record<string, unknown> {
  const base = (currentMetadata && typeof currentMetadata === 'object') ? { ...currentMetadata } : {};
  const existing = getProjectProfile({ metadata: base }) || {};

  const next: ProjectOperatingProfile = { ...existing };
  let changed = false;
  for (const field of TEXT_FIELDS) {
    if (!(field in updates)) continue;
    const raw = updates[field];
    if (raw === null || raw === '') {
      if (next[field] !== undefined) changed = true;
      delete next[field];
    } else {
      const cleaned = cleanField(raw, PROFILE_FIELD_MAX[field]);
      if (cleaned && cleaned !== next[field]) changed = true;
      if (cleaned) next[field] = cleaned;
    }
  }

  if (changed) {
    next.updatedAt = Date.now();
    next.updatedBy = updatedBy;
  }

  return { ...base, profile: next };
}

export function formatProjectProfileForPrompt(profile: ProjectOperatingProfile | null | undefined): string {
  if (isProfileEmpty(profile)) return '';
  const p = profile as ProjectOperatingProfile;
  const lines: string[] = [];
  if (p.contractType) lines.push(`  • Contract: ${p.contractType}`);
  if (p.clientDisposition) lines.push(`  • Client: ${p.clientDisposition}`);
  if (p.currentPhase) lines.push(`  • Phase: ${p.currentPhase}`);
  if (p.priorityNotes) lines.push(`  • Priority notes (may reweight the default ladder): ${p.priorityNotes}`);
  return `\nPROJECT PROFILE (durable — set by the user, never expires):\n${lines.join('\n')}`;
}
