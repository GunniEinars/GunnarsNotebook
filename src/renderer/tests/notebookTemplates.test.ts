/**
 * Template guards.
 *
 * Two templates used to instruct the model to invent content — a "realistic
 * register scaffold" of drawings, and a "logical sequence" of dates when none
 * were found. In a construction context an invented drawings register or
 * programme is indistinguishable from a real one and gets acted on. None of the
 * 21 templates carried a grounding rule, a language rule, or an output route.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  NOTEBOOK_TEMPLATES,
  TEMPLATE_FRAME,
  withTemplateFrame,
  getTemplatePrompt,
} from '../lib/notebookTemplates';

const RENDERER = join(process.cwd(), 'src', 'renderer');

describe('template frame', () => {
  it('carries the rules that must never vary', () => {
    expect(TEMPLATE_FRAME).toContain('Not stated');
    expect(TEMPLATE_FRAME).toContain('never infer');
    expect(TEMPLATE_FRAME).toContain('Never invent identifiers');
    expect(TEMPLATE_FRAME).toContain('language of the sources');
    expect(TEMPLATE_FRAME).toContain('Icelandic');
    expect(TEMPLATE_FRAME).toContain('show_result');
  });

  it('mandates the same status icons as the document-analysis directive', () => {
    const surface = readFileSync(join(RENDERER, 'directives', 'surface_notebook.md'), 'utf8');
    for (const icon of ['✅', '🔄', '⏳', '🚫']) {
      expect(TEMPLATE_FRAME, `frame missing ${icon}`).toContain(icon);
      expect(surface, `directive missing ${icon}`).toContain(icon);
    }
    // The old Meeting Minutes template mandated ❌ for blocked, contradicting
    // the directive, which reserves it for cancelled/rejected only.
    expect(TEMPLATE_FRAME).toContain('Never ❌');
  });

  it('applies to every template prompt', () => {
    for (const template of NOTEBOOK_TEMPLATES) {
      const prompt = getTemplatePrompt(template.id)!;
      expect(prompt, `${template.id} unframed`).toContain('Ground rules for this document');
      expect(prompt, `${template.id} missing name header`).toContain(`[TEMPLATE: ${template.name}]`);
      expect(prompt).toContain(template.body);
    }
  });

  it('returns null for an unknown template id', () => {
    expect(getTemplatePrompt('does-not-exist')).toBeNull();
  });
});

describe('template bodies', () => {
  // Several templates legitimately use these words inside a prohibition
  // ("Do NOT generate a plausible register"), so a match only counts as a
  // licence when it is not negated immediately before.
  const FABRICATION_LICENCES = [
    /generate a (realistic|plausible)/i,
    /create a (logical sequence|realistic|plausible)/i,
    /construct a (plausible|logical)/i,
    /if not listed, generate/i,
    /make up/i,
  ];
  const NEGATED_BEFORE = /\b(do not|don't|never|rather than|instead of|not)\s*$/i;

  it('never instructs the model to invent content', () => {
    const offenders: string[] = [];
    for (const template of NOTEBOOK_TEMPLATES) {
      for (const pattern of FABRICATION_LICENCES) {
        const hit = pattern.exec(template.body);
        if (!hit) continue;
        const preceding = template.body.slice(Math.max(0, hit.index - 24), hit.index);
        if (NEGATED_BEFORE.test(preceding)) continue;
        offenders.push(`${template.id}: "${hit[0]}"`);
      }
    }
    expect(offenders, `templates licensing fabrication:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('still catches a fabrication licence when one is added', () => {
    // Guard on the guard: without this, a too-broad negation carve-out would
    // make the test above pass on any template set at all.
    const body = 'If no drawings are listed, generate a plausible register.';
    const hit = FABRICATION_LICENCES[0].exec(body)!;
    expect(hit).toBeTruthy();
    expect(NEGATED_BEFORE.test(body.slice(Math.max(0, hit.index - 24), hit.index))).toBe(false);
  });

  it('tells the register templates what to do when the sources are empty', () => {
    // A register template that stays silent about the empty case is the one that
    // fills the table with something that looks right.
    for (const template of NOTEBOOK_TEMPLATES.filter((t) => t.group === 'register')) {
      expect(
        /no .*identified|contains? no|(say so|state that) and stop|Not stated/i.test(
          template.body
        ),
        `${template.id} does not say what to do when the sources have nothing`
      ).toBe(true);
    }
  });

  it('uses header-only tables, not blank skeleton rows', () => {
    // `| | |` rows get copied literally by small models.
    const offenders = NOTEBOOK_TEMPLATES.filter((t) =>
      t.body.split('\n').some((line) => /^\|(\s*\|)+\s*$/.test(line.trim()) && !/-{3}/.test(line))
    )
      // The status/comparison grids are deliberately pre-labelled by row.
      .filter((t) => !['status-report', 'bid-comparison', 'project-charter'].includes(t.id))
      .map((t) => t.id);
    expect(offenders, `blank skeleton rows in: ${offenders.join(', ')}`).toEqual([]);
  });

  it('covers the registers the app is built around', () => {
    const ids = new Set(NOTEBOOK_TEMPLATES.map((t) => t.id));
    for (const required of [
      'rfi-log',
      'change-order-register',
      'transmittal-register',
      'submittal-log',
      'bid-comparison',
      'interface-matrix',
      'drawings-register',
      'site-inspection',
      'handover-index',
    ]) {
      expect(ids.has(required), `missing register template: ${required}`).toBe(true);
    }
  });

  it('has a unique id, a name and a description for every template', () => {
    const ids = NOTEBOOK_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of NOTEBOOK_TEMPLATES) {
      expect(t.name.length, `${t.id} name`).toBeGreaterThan(2);
      expect(t.description.length, `${t.id} description`).toBeGreaterThan(10);
      expect(t.body.length, `${t.id} body`).toBeGreaterThan(100);
    }
  });
});

describe('template surfaces', () => {
  it('keeps prompts out of the components — one source of truth', () => {
    for (const file of ['components/notebook/BusinessTemplates.tsx']) {
      const src = readFileSync(join(RENDERER, file), 'utf8');
      expect(src, `${file} still inlines prompts`).not.toContain('prompt: `');
      expect(src).toContain('notebookTemplates');
    }
  });

  it('routes the AI Create tools through the same frame', () => {
    const src = readFileSync(join(RENDERER, 'components/notebook/StudioPanel.tsx'), 'utf8');
    expect(src).toContain('withTemplateFrame(tool.prompt');
  });

  it('produces a prompt the document-analysis path will recognise', () => {
    const prompt = withTemplateFrame('body text', 'Some Template');
    expect(prompt.startsWith('[TEMPLATE: Some Template]')).toBe(true);
  });
});
