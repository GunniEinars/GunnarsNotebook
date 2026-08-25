/**
 * Module-initialisation smoke test.
 *
 * Many prompts are now built at MODULE LOAD time (`const X = \`${buildAtlasAgentPrompt(...)}\``).
 * If an import cycle ever puts `atlasPrompt` after one of its consumers in the
 * initialisation order, those constants silently become "undefined…" strings
 * rather than throwing. Importing the real modules and asserting the prompts are
 * whole is the only way to catch that.
 */

import { describe, it, expect } from 'vitest';

describe('module-load prompt construction', () => {
  it('builds every module-scope prompt with the identity intact', async () => {
    const [
      { PROMPTS },
      planning,
      weekly,
      morning,
      insight,
      risk,
      schedule,
      task,
      resource,
      gantt,
      narrative,
      kickoff,
    ] = await Promise.all([
      import('../lib/icelandicPrompts'),
      import('../lib/autonomousAgent/planningLayer'),
      import('../lib/weeklyStatusService'),
      import('../lib/agents/morningBriefAgent'),
      import('../lib/agents/insightAgent'),
      import('../lib/agents/riskAgent'),
      import('../lib/agents/scheduleAgent'),
      import('../lib/agents/taskAgent'),
      import('../lib/agents/resourceGuardAgent'),
      import('../lib/atlasGanttService'),
      import('../lib/atlasRiskNarrativeService'),
      import('../lib/kickoffWizardService'),
    ]);

    // Every module must have loaded — a cycle would throw or yield undefined.
    for (const mod of [planning, weekly, morning, insight, risk, schedule, task, resource, gantt, narrative, kickoff]) {
      expect(mod).toBeTruthy();
    }

    const icelandicPrompts = Object.entries(PROMPTS).filter(([k]) => k.endsWith('_IS'));
    expect(icelandicPrompts.length).toBeGreaterThan(5);
    for (const [key, value] of icelandicPrompts) {
      expect(typeof value, key).toBe('string');
      expect(value, `${key} lost its interpolation`).not.toContain('undefined');
      // The ones that carry the identity must carry all of it, plus the language pin.
      if ((value as string).includes('Atlas')) {
        expect(value, `${key} missing Icelandic language rule`).toContain('MÁLREGLA');
        expect(value, `${key} missing app name`).toContain('Gunnars Notebook');
      }
    }
  });

  it('builds the autonomous loop prompts with identity and standards', async () => {
    const { buildAtlasLoopPrompt } = await import('../lib/atlasPrompt');
    const loop = buildAtlasLoopPrompt();
    expect(loop).toContain('Atlas');
    expect(loop).toContain('Quality standard');
    expect(loop).not.toContain('undefined');
  });
});
