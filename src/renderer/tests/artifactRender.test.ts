/**
 * The professional renderer: presentation is APP-OWNED.
 *
 * What must hold whatever a document contains:
 *   • every value is escaped — a model-authored or email-derived title cannot
 *     execute markup in the print path;
 *   • a table renders as a table, a checklist as a checklist;
 *   • a value the project does not have renders as a marker ("Óstaðfest"),
 *     never as a blank that reads like a fact;
 *   • entity links render the LIVE label, never a stored copy.
 */

import { describe, it, expect } from 'vitest';
import {
  artifactTypeLabel,
  esc,
  renderVerkisHtml,
  renderVerkisMarkdown,
  sectionsOf,
  type ArtifactRenderModel,
} from '../lib/artifacts/renderModel';

const model = (overrides: Partial<ArtifactRenderModel> = {}): ArtifactRenderModel => ({
  title: 'Production Floor Change — Execution Plan',
  artifactType: 'execution_plan',
  artifactTypeLabel: artifactTypeLabel('execution_plan'),
  projectId: 'p1',
  projectName: 'Ölgerðin',
  projectNr: '25150001',
  revisionNumber: 3,
  documentRevision: '01',
  date: '2026-09-24',
  language: 'is',
  sections: sectionsOf([
    { id: 'h1', type: 'heading', level: 1, text: 'Prework' },
    { id: 'p1', type: 'paragraph', text: 'Survey before demolition.' },
    { id: 'c1', type: 'checklist', items: [{ id: 'i1', text: 'Isolate power', checked: true, owner: 'Jón' }] },
    {
      id: 't1',
      type: 'table',
      columns: ['Task', 'Owner'],
      rows: [{ id: 'r1', cells: ['Survey', 'Jón'] }],
    },
    { id: 'e1', type: 'entity_reference', entityType: 'rfi', entityId: 'rfi-1' },
  ]),
  entityLabels: new Map([['rfi:rfi-1', 'RFI-004 — Frágangur á þakkanti']]),
  sourceManifest: [{ sourceType: 'rfi', sourceId: 'rfi-1' }],
  missing: [],
  ...overrides,
});

describe('structure survives to the page', () => {
  it('a table becomes a table and a checklist becomes a checklist', () => {
    const html = renderVerkisHtml(model());
    expect(html).toContain('<table>');
    expect(html).toContain('<th>Task</th>');
    expect(html).toContain('<td>Jón</td>');
    expect(html).toContain('☒');
    expect(html).toContain('class="checklist"');
  });

  it('an entity link renders the LIVE label, not the id', () => {
    const html = renderVerkisHtml(model());
    expect(html).toContain('RFI-004 — Frágangur á þakkanti');
    expect(html).not.toContain('rfi-1');
  });

  it('an unresolvable link still renders — as a marker, never as its raw id', () => {
    // 3.69.0 asserted the raw id appeared here, i.e. it certified the defect: a
    // formal Verkís document printing an internal identifier. The link must stay
    // visible (a missing row is information) and say what it is.
    const html = renderVerkisHtml(model({ entityLabels: new Map() }));
    expect(html).toContain('færsla fannst ekki');
    expect(html).not.toContain('rfi-1');
  });

  it('the document revision and the draft revision it came from are both stated', () => {
    const html = renderVerkisHtml(model());
    expect(html).toContain('01');
    expect(html).toContain('3');
  });

  it('a draft (never published) says so instead of claiming a revision', () => {
    const html = renderVerkisHtml(model({ documentRevision: '' }));
    expect(html).toContain('Vinnsluútgáfa');
  });
});

describe('escaping — the print path cannot execute anything', () => {
  it('escapes the characters that end a string in HTML', () => {
    expect(esc('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(esc('"quoted" & \'apostrophe\'')).toBe('&quot;quoted&quot; &amp; &#39;apostrophe&#39;');
  });

  it('a hostile title cannot break out of the document', () => {
    const html = renderVerkisHtml(
      model({
        title: '</title><script>alert(1)</script>',
        sections: sectionsOf([{ id: 'p1', type: 'paragraph', text: '<img src=x onerror=alert(1)>' }]),
      })
    );
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;img');
  });

  it('an Icelandic title survives intact — no truncation at a byte boundary', () => {
    const html = renderVerkisHtml(model({ title: 'Þyngdartakmörk á milligólfi — skoðun' }));
    expect(html).toContain('Þyngdartakmörk á milligólfi — skoðun');
  });
});

describe('markers, not blanks', () => {
  it('a missing project name renders as the marker rather than an empty cell', () => {
    const html = renderVerkisHtml(model({ projectName: '', projectNr: '' }));
    expect(html).toContain('Óstaðfest');
  });

  it('an empty table cell prints the marker, not a hole', () => {
    const html = renderVerkisHtml(
      model({
        sections: sectionsOf([
          { id: 't1', type: 'table', columns: ['A'], rows: [{ id: 'r1', cells: [''] }] },
        ]),
      })
    );
    expect(html).toContain('Óstaðfest');
  });
});

describe('markdown mirrors the HTML for the byte renderers', () => {
  it('includes the title, type, revision and the linked label', () => {
    const md = renderVerkisMarkdown(model());
    expect(md).toContain('# Production Floor Change — Execution Plan');
    expect(md).toContain('RFI-004 — Frágangur á þakkanti');
    expect(md).toContain('| Task | Owner |');
  });
});

describe('type labels', () => {
  it('renders Icelandic by default and English on request, never a raw slug', () => {
    expect(artifactTypeLabel('execution_plan')).toBe('Framkvæmdaáætlun');
    expect(artifactTypeLabel('execution_plan', 'en')).toBe('Execution plan');
    expect(artifactTypeLabel('unknown_type')).not.toContain('_');
  });
});

describe('a chapter whose content is in its subsections is not "empty" (3.69.1, found in Word)', () => {
  it('marks only headings that hold nothing at all', async () => {
    const { sectionsOf } = await import('../lib/artifacts/renderModel');
    const sections = sectionsOf([
      { id: 'a', type: 'heading', level: 1, text: 'Undirbúningur' },
      { id: 'b', type: 'heading', level: 2, text: 'Rafmagnsrof' },
      { id: 'c', type: 'paragraph', text: 'Rofið fyrir niðurrif.' },
      { id: 'd', type: 'heading', level: 1, text: 'Niðurrif' },
      { id: 'e', type: 'heading', level: 1, text: 'Framkvæmdir' },
      { id: 'f', type: 'paragraph', text: 'Ný lína.' },
      { id: 'g', type: 'heading', level: 2, text: 'Frágangur' },
      { id: 'h', type: 'heading', level: 1, text: 'Viðauki' },
    ] as any);
    const empty = Object.fromEntries(sections.map((s) => [s.heading, !!s.empty]));
    // Rendered in Word before the fix: "Undirbúningur" printed "Ekkert skráð í
    // þennan kafla." directly above its own subsection.
    expect(empty).toEqual({
      Undirbúningur: false,
      Rafmagnsrof: false,
      Niðurrif: true,
      Framkvæmdir: false,
      Frágangur: true,
      Viðauki: true,
    });
  });
});
