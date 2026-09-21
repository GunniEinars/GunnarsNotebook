/**
 * The one Skill registry — code-defined, not a database table (ATLAS_EVOLUTION_PLAN.md
 * §7: no evidenced need yet for user/PM-authored Skills; building that storage/
 * versioning/rollback model ahead of a real requirement is exactly the
 * "don't design for hypothetical future requirements" rule this repo leads with).
 *
 * Deliberately NOT dynamically mutable: no plugin loader, no file scanning, no
 * runtime install. Built-in Skills register themselves once, at import time,
 * from `index.ts`.
 */

import type { SkillDefinition } from './types';

const registry = new Map<string, Map<number, SkillDefinition>>();

/** Throws on a duplicate id+version — a Skill's contract must never be silently replaced. */
export function registerSkill(def: SkillDefinition): void {
  let versions = registry.get(def.id);
  if (!versions) {
    versions = new Map();
    registry.set(def.id, versions);
  }
  if (versions.has(def.version)) {
    throw new Error(`Skill "${def.id}" v${def.version} is already registered.`);
  }
  versions.set(def.version, def);
}

/** Highest registered version for this id, or `undefined` if the id is unknown. */
export function latestVersion(skillId: string): number | undefined {
  const versions = registry.get(skillId);
  if (!versions || versions.size === 0) return undefined;
  return Math.max(...versions.keys());
}

/**
 * Look up a Skill. Omitting `version` resolves to the latest registered —
 * a Routine that recorded a version at creation time must pass it explicitly,
 * so an old commitment never silently runs against a newer, materially
 * different contract (§4 of the brief).
 */
export function getSkill(skillId: string, version?: number): SkillDefinition | undefined {
  const versions = registry.get(skillId);
  if (!versions) return undefined;
  if (version === undefined) {
    const latest = latestVersion(skillId);
    return latest === undefined ? undefined : versions.get(latest);
  }
  return versions.get(version);
}

export interface SkillMetadata {
  id: string;
  version: number;
  name: string;
  description: string;
  scope: SkillDefinition['scope'];
  execution: SkillDefinition['execution'];
  /** Natural-language requests this Skill answers — see `SkillDefinition`. */
  routingHints: string[];
}

/** Safe, read-only metadata for every registered Skill (latest version of each id). */
export function listSkills(): SkillMetadata[] {
  const out: SkillMetadata[] = [];
  for (const id of registry.keys()) {
    const def = getSkill(id);
    if (!def) continue;
    out.push({
      id: def.id,
      version: def.version,
      name: def.name,
      description: def.description,
      scope: def.scope,
      execution: def.execution,
      routingHints: def.routingHints,
    });
  }
  return out;
}

/** Test-only: clears every registered Skill so each test file starts from a known state. */
export function __resetRegistryForTests(): void {
  registry.clear();
}
