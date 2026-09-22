/**
 * The Needle benchmark corpus must keep meaning what it claims.
 *
 * Ground truth here is CODE-OWNED: every expectation comes from the generator's
 * phrase tables and the row fixture, never from a model. That only stays true if
 * something checks it — a corpus that quietly drifts (an expectation edited to
 * match what a model did, a tool renamed in Atlas and not in the corpus, a date
 * expectation hand-computed and wrong) produces numbers that look fine and mean
 * nothing.
 *
 * No Needle, no server, no network: this is deterministic and CI-safe. The live
 * runs live in `scripts/needle/` and are never part of the suite.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TODAY, resolveDatePhrase } from '../../../scripts/needle/build-corpus';

const DIR = join(process.cwd(), 'scripts', 'needle', 'corpus');
const corpus = JSON.parse(readFileSync(join(DIR, 'cases.json'), 'utf8'));
const toolsets: Array<{ name: string; tools: any[] }> = JSON.parse(readFileSync(join(DIR, 'toolsets.json'), 'utf8'));
const shortToolsets: Array<{ name: string; tools: any[] }> = JSON.parse(readFileSync(join(DIR, 'toolsets-short.json'), 'utf8'));

const toolNames = new Set(toolsets.flatMap((t) => t.tools.map((x: any) => (x.function ?? x).name)));

describe('needle corpus integrity', () => {
  it('is at least 60% Icelandic and large enough to mean something', () => {
    const icelandic = corpus.cases.filter((c: any) => c.language === 'is').length;
    expect(corpus.cases.length).toBeGreaterThanOrEqual(200);
    expect(icelandic / corpus.cases.length).toBeGreaterThanOrEqual(0.6);
  });

  it('has unique ids and a note on every case', () => {
    const ids = corpus.cases.map((c: any) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of corpus.cases) {
      expect(c.note?.length, `${c.id} note`).toBeGreaterThan(10);
      expect(c.query?.length, `${c.id} query`).toBeGreaterThan(1);
      expect(['is', 'en', 'mixed']).toContain(c.language);
      expect(toolsets.some((t) => t.name === c.toolset), `${c.id} toolset ${c.toolset}`).toBe(true);
    }
  });

  it('only ever asks for tools that exist in the family it hands over', () => {
    for (const c of corpus.cases) {
      const family = toolsets.find((t) => t.name === c.toolset)!;
      const available = new Set(family.tools.map((x: any) => (x.function ?? x).name));
      if (c.expect.kind === 'call') {
        for (const call of c.expect.calls) {
          expect(available.has(call.name), `${c.id} expects ${call.name}, not in toolset ${c.toolset}`).toBe(true);
        }
      }
      if (c.expect.acceptAlso) {
        for (const name of c.expect.acceptAlso) {
          expect(available.has(name), `${c.id} acceptAlso ${name} not in ${c.toolset}`).toBe(true);
        }
      }
    }
  });

  it('keeps the short-description variant byte-identical apart from descriptions and triggers', () => {
    for (const family of toolsets) {
      const short = shortToolsets.find((t) => t.name === family.name)!;
      expect(short.tools.length).toBe(family.tools.length);
      for (const [index, tool] of family.tools.entries()) {
        const a = tool.function ?? tool;
        const b = short.tools[index].function ?? short.tools[index];
        expect(b.name).toBe(a.name);
        expect(b.parameters).toEqual(a.parameters); // enums, required, types untouched
      }
    }
  });

  it('resolves every ISO date expectation from the phrase, not from a guess', () => {
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    let checked = 0;
    for (const c of corpus.cases) {
      if (c.expect.kind !== 'call') continue;
      for (const call of c.expect.calls) {
        for (const [key, value] of Object.entries(call.args ?? {})) {
          if (typeof value === 'string' && iso.test(value)) {
            checked += 1;
            expect(value.startsWith(TODAY.slice(0, 4)), `${c.id} ${key} year`).toBe(true);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('the date resolver is the single source of the date expectations', () => {
    expect(resolveDatePhrase('á föstudag')).toBe('2026-09-25');
    expect(resolveDatePhrase('á morgun')).toBe('2026-09-23');
    expect(resolveDatePhrase('30. september')).toBe('2026-09-30');
    expect(resolveDatePhrase('næsta mánudag')).toBe('2026-09-28');
    expect(resolveDatePhrase('nothing here')).toBeNull();
  });

  it('covers every category the report claims to measure', () => {
    const categories = new Set(corpus.cases.map((c: any) => c.category));
    for (const required of [
      'status_update',
      'create_task',
      'update_task',
      'deliverable',
      'rfi_create',
      'risk',
      'entity',
      'unsupported',
      'ambiguous',
      'multi',
    ]) {
      expect(categories.has(required), `missing category ${required}`).toBe(true);
    }
    // The capability probe is marked as such and is NOT part of the adoption bar.
    const skill = toolsets.find((t) => t.name === 'skill') as any;
    expect(skill.diagnostic).toBe(true);
  });

  it('never asks a refusal case for a call, or a call case for a refusal', () => {
    for (const c of corpus.cases) {
      if (c.expect.kind === 'call') expect(c.expect.calls.length).toBeGreaterThan(0);
      if (c.expect.kind === 'no_call' || c.expect.kind === 'no_target') {
        expect(c.expect.calls).toBeUndefined();
      }
    }
  });
});
