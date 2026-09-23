/**
 * The one canonical Skill execution path — every producible result shape,
 * against two small FAKE Skills (not the real two) so this is a pure test of
 * `runSkill()`'s own logic: resolve, verify version, enforce scope, validate
 * input, execute, validate output, classify failure truthfully.
 * ATLAS_EVOLUTION_PLAN.md Delivery 3, brief §8/§9.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { z } from 'zod';
import { runSkill } from '../lib/skills/executor';
import { registerSkill, __resetRegistryForTests } from '../lib/skills/registry';
import type { SkillDefinition, SkillExecutionContext } from '../lib/skills/types';

const projectSkill: SkillDefinition<{ n: number }, { doubled: number }> = {
  id: 'project_fake',
  version: 1,
  name: 'Project Fake',
  description: 'A fake project-scoped skill for executor tests.',
  scope: 'project',
  execution: 'deterministic',
  inputSchema: z.object({ n: z.number().int().min(0) }),
  outputSchema: z.object({ doubled: z.number() }),
  execute: async (input) => ({ doubled: input.n * 2 }),
};

const globalSkill: SkillDefinition<Record<string, never>, { ok: true }> = {
  id: 'global_fake',
  version: 1,
  name: 'Global Fake',
  description: 'A fake global-scoped skill for executor tests.',
  scope: 'global',
  execution: 'deterministic',
  inputSchema: z.object({}),
  outputSchema: z.object({ ok: z.literal(true) }),
  execute: async () => ({ ok: true }),
};

const ctx = (over: Partial<SkillExecutionContext> = {}): SkillExecutionContext => ({
  source: 'interactive',
  ...over,
});

beforeEach(() => {
  __resetRegistryForTests();
  registerSkill(projectSkill);
  registerSkill(globalSkill);
});

describe('runSkill — success', () => {
  it('returns validated output on a well-formed call', async () => {
    const result = await runSkill('project_fake', { n: 3 }, ctx({ projectId: 'p1' }));
    expect(result).toEqual({ ok: true, skillId: 'project_fake', version: 1, output: { doubled: 6 } });
  });

  it('a global-scoped skill runs with no projectId at all', async () => {
    const result = await runSkill('global_fake', {}, ctx());
    expect(result).toEqual({ ok: true, skillId: 'global_fake', version: 1, output: { ok: true } });
  });
});

describe('runSkill — resolution failures', () => {
  it('skill_not_found for an unregistered id', async () => {
    const result = await runSkill('nope', {}, ctx());
    expect(result).toEqual({ ok: false, skillId: 'nope', version: undefined, error: 'skill_not_found', detail: expect.any(String) });
  });

  it('version_mismatch when an explicit version is requested and not registered', async () => {
    const result = await runSkill('project_fake', { n: 1 }, ctx({ projectId: 'p1' }), { version: 99 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('version_mismatch');
  });
});

describe('runSkill — scope enforcement', () => {
  it('missing_scope when a project-scoped skill is called with no projectId', async () => {
    const result = await runSkill('project_fake', { n: 1 }, ctx());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('missing_scope');
  });

  it('never even reaches input validation when scope is missing', async () => {
    // n: -1 would ALSO fail input validation — missing_scope must win, proving
    // the executor checks scope BEFORE input, not after.
    const result = await runSkill('project_fake', { n: -1 }, ctx());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('missing_scope');
  });
});

describe('runSkill — input validation', () => {
  it('invalid_input on a schema violation', async () => {
    const result = await runSkill('project_fake', { n: -1 }, ctx({ projectId: 'p1' }));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('invalid_input');
      expect(result.detail).toBeTruthy();
    }
  });

  it('invalid_input when required input is missing entirely', async () => {
    const result = await runSkill('project_fake', {}, ctx({ projectId: 'p1' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('invalid_input');
  });
});

describe('runSkill — execution and output failures', () => {
  it('execution_failed when execute() throws a plain error', async () => {
    const throwing: SkillDefinition<Record<string, never>, Record<string, never>> = {
      ...globalSkill,
      id: 'throwing',
      execute: async () => {
        throw new Error('boom');
      },
    };
    registerSkill(throwing);
    const result = await runSkill('throwing', {}, ctx());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('execution_failed');
      expect(result.detail).toBe('boom');
    }
  });

  it('invalid_output when execute() self-reports via the "invalid_output:" prefix', async () => {
    const selfRejecting: SkillDefinition<Record<string, never>, Record<string, never>> = {
      ...globalSkill,
      id: 'self_rejecting',
      execute: async () => {
        throw new Error('invalid_output: referenced unknown id "xyz"');
      },
    };
    registerSkill(selfRejecting);
    const result = await runSkill('self_rejecting', {}, ctx());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('invalid_output');
      expect(result.detail).toContain('unknown id');
    }
  });

  it('invalid_output — defense in depth — when execute() returns a value that fails the declared outputSchema without throwing', async () => {
    const misbehaving: SkillDefinition<Record<string, never>, { ok: true }> = {
      ...globalSkill,
      id: 'misbehaving',
      execute: async () => ({ ok: false }) as any, // violates outputSchema's z.literal(true)
    };
    registerSkill(misbehaving);
    const result = await runSkill('misbehaving', {}, ctx());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('invalid_output');
  });
});
