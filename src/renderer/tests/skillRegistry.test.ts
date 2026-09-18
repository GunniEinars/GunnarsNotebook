/**
 * The Skill registry — code-defined, not a database table. No dynamic
 * loader, no plugin scanning: a Skill exists only because something called
 * `registerSkill()` at import time. ATLAS_EVOLUTION_PLAN.md Delivery 3.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { z } from 'zod';
import { registerSkill, getSkill, latestVersion, listSkills, __resetRegistryForTests } from '../lib/skills/registry';
import type { SkillDefinition } from '../lib/skills/types';

function makeSkill(over: Partial<SkillDefinition> = {}): SkillDefinition {
  return {
    id: 'test_skill',
    version: 1,
    name: 'Test Skill',
    description: 'A skill for tests.',
    scope: 'project',
    execution: 'deterministic',
    inputSchema: z.object({}),
    outputSchema: z.object({}),
    execute: async () => ({}),
    ...over,
  };
}

beforeEach(() => {
  __resetRegistryForTests();
});

describe('registerSkill / getSkill', () => {
  it('registers and retrieves a Skill by id', () => {
    const def = makeSkill();
    registerSkill(def);
    expect(getSkill('test_skill')).toBe(def);
  });

  it('returns undefined for an unknown id', () => {
    expect(getSkill('does_not_exist')).toBeUndefined();
  });

  it('omitting version resolves to the latest registered', () => {
    const v1 = makeSkill({ version: 1 });
    const v2 = makeSkill({ version: 2 });
    registerSkill(v1);
    registerSkill(v2);
    expect(getSkill('test_skill')).toBe(v2);
  });

  it('an explicit version resolves to exactly that version, even when a newer one exists', () => {
    const v1 = makeSkill({ version: 1 });
    const v2 = makeSkill({ version: 2 });
    registerSkill(v1);
    registerSkill(v2);
    expect(getSkill('test_skill', 1)).toBe(v1);
    expect(getSkill('test_skill', 2)).toBe(v2);
  });

  it('an unsupported explicit version returns undefined rather than silently falling back', () => {
    registerSkill(makeSkill({ version: 1 }));
    expect(getSkill('test_skill', 99)).toBeUndefined();
  });

  it('throws on a duplicate id+version — a Skill contract must never be silently replaced', () => {
    registerSkill(makeSkill({ version: 1 }));
    expect(() => registerSkill(makeSkill({ version: 1 }))).toThrow(/already registered/);
  });

  it('does not throw when the same id registers a genuinely new version', () => {
    registerSkill(makeSkill({ version: 1 }));
    expect(() => registerSkill(makeSkill({ version: 2 }))).not.toThrow();
  });
});

describe('latestVersion', () => {
  it('is undefined for an unregistered id', () => {
    expect(latestVersion('nope')).toBeUndefined();
  });

  it('is the highest registered version number', () => {
    registerSkill(makeSkill({ version: 1 }));
    registerSkill(makeSkill({ version: 3 }));
    registerSkill(makeSkill({ version: 2 }));
    expect(latestVersion('test_skill')).toBe(3);
  });
});

describe('listSkills', () => {
  it('is empty when nothing is registered', () => {
    expect(listSkills()).toEqual([]);
  });

  it('lists safe metadata only, for the latest version of each id', () => {
    registerSkill(makeSkill({ id: 'a', version: 1, name: 'Skill A' }));
    registerSkill(makeSkill({ id: 'a', version: 2, name: 'Skill A v2' }));
    registerSkill(makeSkill({ id: 'b', version: 1, name: 'Skill B', scope: 'global', execution: 'bounded_inference' }));

    const list = listSkills();
    expect(list).toHaveLength(2);
    const a = list.find((s) => s.id === 'a');
    const b = list.find((s) => s.id === 'b');
    expect(a).toEqual({ id: 'a', version: 2, name: 'Skill A v2', description: 'A skill for tests.', scope: 'project', execution: 'deterministic' });
    expect(b).toMatchObject({ id: 'b', version: 1, scope: 'global', execution: 'bounded_inference' });
    // No `execute`/`inputSchema`/`outputSchema` leaked into the metadata surface.
    expect(a).not.toHaveProperty('execute');
  });
});
