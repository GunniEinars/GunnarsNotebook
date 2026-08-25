/**
 * Guards on Atlas's identity architecture.
 *
 * The failure these protect against is quiet: a second persona gets added
 * somewhere, or a layer gets restated with slightly different words, and the
 * model silently follows the later/closer one. Nothing crashes; Atlas just stops
 * being Atlas. Each test below corresponds to a defect that was actually found.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  ATLAS_IDENTITY,
  ATLAS_BEHAVIOUR,
  atlasPromptSections,
  buildAtlasChatPrompt,
  buildAtlasLoopPrompt,
  buildAtlasAgentPrompt,
} from '../lib/atlasPrompt';
import { LOCAL_DIRECTIVE_RESERVE_CHARS } from '../lib/models';

const DIRECTIVES = join(process.cwd(), 'src', 'renderer', 'directives');

const ctx = {
  today: '2026-08-25',
  dayOfWeek: 'Tuesday',
  tomorrow: '2026-08-26',
  time: '09:30',
  nextDays: 'Wed 26, Thu 27, Fri 28',
  currentPage: 'projects',
  liveData: 'Projects: "Heiðarsel" (id:abc) [active]',
  memory: 'Client prefers Friday site meetings.',
};

describe('directive files', () => {
  it('carries no byte-order mark — it would become the first character of the prompt', () => {
    for (const file of readdirSync(DIRECTIVES)) {
      const text = readFileSync(join(DIRECTIVES, file), 'utf8');
      expect(text.charCodeAt(0), `${file} starts with U+FEFF`).not.toBe(0xfeff);
    }
  });

  it('uses no {{placeholders}} — volatile values are appended as real sections', () => {
    for (const file of readdirSync(DIRECTIVES)) {
      const text = readFileSync(join(DIRECTIVES, file), 'utf8');
      const found = text.match(/\{\{[A-Z_]+\}\}/g);
      expect(found, `${file} still templates ${found?.join(', ')}`).toBeNull();
    }
  });

  it('holds only the layered set — the old extension files are gone', () => {
    const files = readdirSync(DIRECTIVES).sort();
    expect(files).toEqual([
      'atlas_app.md',
      'atlas_behaviour.md',
      'atlas_identity.md',
      'atlas_standards.md',
      'surface_cloud.md',
      'surface_local.md',
      'surface_notebook.md',
    ]);
  });
});

describe('identity', () => {
  it('names Atlas, the app, the employer and the contract standard', () => {
    expect(ATLAS_IDENTITY).toContain('Atlas');
    expect(ATLAS_IDENTITY).toContain('Gunnars Notebook');
    expect(ATLAS_IDENTITY).toContain('Verkís');
    expect(ATLAS_IDENTITY).toContain('ÍST 35:2018');
  });

  it('appears exactly once in every assembled prompt — never restated by a layer', () => {
    const firstLine = ATLAS_IDENTITY.split('\n')[0];
    for (const mode of ['local', 'cloud'] as const) {
      for (const documentMode of [false, true]) {
        const prompt = buildAtlasChatPrompt({ mode, documentMode, context: ctx });
        const occurrences = prompt.split(firstLine).length - 1;
        expect(occurrences, `${mode} doc=${documentMode}`).toBe(1);
      }
    }
    expect(buildAtlasLoopPrompt().split(firstLine).length - 1).toBe(1);
    expect(buildAtlasAgentPrompt('role').split(firstLine).length - 1).toBe(1);
  });

  it('reaches every surface, including the loop and the background agents', () => {
    expect(buildAtlasChatPrompt({ mode: 'local', context: ctx })).toContain('Atlas');
    expect(buildAtlasChatPrompt({ mode: 'cloud', context: ctx })).toContain('Atlas');
    expect(buildAtlasLoopPrompt()).toContain('Atlas');
    expect(buildAtlasAgentPrompt('You are writing the brief.')).toContain('Atlas');
  });
});

describe('layering', () => {
  it('puts the volatile live section last so the static prefix stays cacheable', () => {
    for (const mode of ['local', 'cloud'] as const) {
      const sections = atlasPromptSections({ mode, context: ctx });
      expect(sections[sections.length - 1].name).toBe('live');
      expect(sections.filter((s) => s.name === 'live')).toHaveLength(1);
    }
  });

  it('keeps identity ahead of everything except an explicit language override', () => {
    const plain = atlasPromptSections({ mode: 'cloud', context: ctx });
    expect(plain[0].name).toBe('identity');

    const overridden = atlasPromptSections({
      mode: 'cloud',
      languageRule: 'LANGUAGE RULE: Respond in Icelandic only.',
      context: ctx,
    });
    expect(overridden[0].name).toBe('language');
    expect(overridden[1].name).toBe('identity');
  });

  it('withholds conversational licence from the autonomous loop', () => {
    const loop = buildAtlasLoopPrompt();
    // The loop answers in strict JSON; behaviour rules would corrupt that contract.
    expect(loop).not.toContain(ATLAS_BEHAVIOUR.split('\n')[0]);
    expect(loop).not.toContain('confirm in one sentence');
    // But it must still carry the quality bar.
    expect(loop).toContain('Quality standard');
  });

  it('adds document grounding rules only when documents are inlined', () => {
    const without = buildAtlasChatPrompt({ mode: 'cloud', context: ctx });
    const with_ = buildAtlasChatPrompt({ mode: 'cloud', documentMode: true, context: ctx });
    expect(without).not.toContain('Not stated in document');
    expect(with_).toContain('Not stated in document');
  });

  it('pays for the app guide on cloud but not by default on local', () => {
    expect(
      atlasPromptSections({ mode: 'cloud', context: ctx }).some((s) => s.name === 'appGuide')
    ).toBe(true);
    expect(
      atlasPromptSections({ mode: 'local', context: ctx }).some((s) => s.name === 'appGuide')
    ).toBe(false);
    expect(
      atlasPromptSections({ mode: 'local', includeAppGuide: true, context: ctx }).some(
        (s) => s.name === 'appGuide'
      )
    ).toBe(true);
  });
});

describe('size', () => {
  it('keeps the local directive inside the reserve the policy budgets for', () => {
    const sections = atlasPromptSections({ mode: 'local', documentMode: true, context: ctx });
    const staticChars = sections
      .filter((s) => s.name !== 'live')
      .reduce((sum, s) => sum + s.text.length, 0);
    expect(
      staticChars,
      `local directive is ${staticChars} chars; raise LOCAL_DIRECTIVE_RESERVE_CHARS ` +
        `(and DEFAULT_LOCAL_CONTEXT_CHARS with it) or shrink a layer`
    ).toBeLessThanOrEqual(LOCAL_DIRECTIVE_RESERVE_CHARS);
  });
});

describe('budget invariant', () => {
  it('leaves room for the user message at the default local budget', async () => {
    const { DEFAULT_LOCAL_CONTEXT_CHARS } = await import('../lib/models');
    const { USER_FLOOR_CHARS } = await import('../lib/promptBudget');
    // If this fails, local turns start logging DIRECTIVE TOO LARGE and history
    // gets squeezed to nothing — raise DEFAULT_LOCAL_CONTEXT_CHARS or shrink the
    // directive. This is the arithmetic that used to be wrong.
    expect(LOCAL_DIRECTIVE_RESERVE_CHARS + USER_FLOOR_CHARS).toBeLessThanOrEqual(
      DEFAULT_LOCAL_CONTEXT_CHARS
    );
  });

  it('keeps the slider floor above the directive reserve', async () => {
    const { LOCAL_CONTEXT_CHARS_MIN, LOCAL_CONTEXT_CHARS_MAX, DEFAULT_LOCAL_CONTEXT_CHARS } =
      await import('../lib/models');
    expect(LOCAL_CONTEXT_CHARS_MIN).toBeGreaterThanOrEqual(
      Math.round(LOCAL_DIRECTIVE_RESERVE_CHARS * 0.8)
    );
    expect(DEFAULT_LOCAL_CONTEXT_CHARS).toBeGreaterThanOrEqual(LOCAL_CONTEXT_CHARS_MIN);
    expect(DEFAULT_LOCAL_CONTEXT_CHARS).toBeLessThanOrEqual(LOCAL_CONTEXT_CHARS_MAX);
  });
});
