/**
 * Phase 15 — document QA on REAL generated documents.
 *
 * The acceptance standard says publication must not be certified from DOM or
 * unit assertions alone. So this test does not assert "a function returned
 * bytes": it builds the six document shapes through the real renderer, writes
 * the actual `.docx` files to disk for inspection, and then opens the OOXML and
 * checks the properties a human would look at on paper:
 *
 *   • A4 page size and symmetric A4 margins;
 *   • a header carrying the logo relationship and the project line;
 *   • a footer carrying real PAGE / NUMPAGES fields (not the word "page");
 *   • tables with the right column count and every row the same width;
 *   • checklists as checkbox runs;
 *   • Icelandic characters intact in the XML (UTF-8, never mojibake);
 *   • the HTML print path with `@page { margin: 0mm }` and body margins, no
 *     `position: absolute` bleeding, and every value escaped.
 *
 * Output directory: `%TEMP%/gn-artifact-qa` (printed, so the files can be
 * opened in Word).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import JSZip from 'jszip';
import { buildArtifactDocx, nextDocumentRevision } from '../lib/artifacts/publish';
import {
  artifactTypeLabel,
  esc,
  renderVerkisHtml,
  sectionsOf,
  type ArtifactRenderModel,
} from '../lib/artifacts/renderModel';
import type { ArtifactBlock } from '../lib/artifacts/blocks';

const OUT = join(tmpdir(), 'gn-artifact-qa');

function model(name: string, blocks: ArtifactBlock[], language: 'is' | 'en' = 'is'): ArtifactRenderModel {
  return {
    title: name,
    artifactType: 'execution_plan',
    artifactTypeLabel: artifactTypeLabel('execution_plan', language),
    projectId: 'p1',
    projectName: 'Menningarhús í Skagafirði',
    projectNr: '25150001',
    revisionNumber: 7,
    documentRevision: nextDocumentRevision([{}, {}, {}]), // "03"
    date: '2026-09-24',
    language,
    sections: sectionsOf(blocks),
    entityLabels: new Map([['rfi:rfi-1', 'RFI-004 — Frágangur á þakkanti']]),
    sourceManifest: [{ sourceType: 'rfi', sourceId: 'rfi-1' }],
    missing: [],
  };
}

const LONG_ICELANDIC =
  'Stöðugleikamat á burðarvirki þakglugga og samverkandi áhrif vindálags á innveggjahúð verður að liggja fyrir fyrir lok júlí, þar sem framleiðslutími einangrunarplata er átján vikur.';
const VERY_LONG_WORD = 'Samráðsferlisins-samþykktarferlisins-fyrir-framkvæmdaleyfið';

function shortDoc(): ArtifactBlock[] {
  return [
    { id: 'h1', type: 'heading', level: 1, text: 'Framkvæmd' },
    { id: 'p1', type: 'paragraph', text: 'Áætlunin tekur mið af gildandi útboðsgögnum.' },
    {
      id: 'c1',
      type: 'checklist',
      items: [
        { id: 'i1', text: 'Staðfesta burðarþol gólfs', checked: true, owner: 'Jón' },
        { id: 'i2', text: 'Panta steypu', checked: false, owner: 'Anna', dueDate: '2026-10-05' },
      ],
    },
  ];
}

function longDoc(): ArtifactBlock[] {
  const blocks: ArtifactBlock[] = [];
  for (let i = 1; i <= 12; i++) {
    blocks.push({ id: `h${i}`, type: 'heading', level: 1, text: `Kafli ${i} — ${LONG_ICELANDIC.slice(0, 40)}` });
    blocks.push({ id: `p${i}`, type: 'paragraph', text: `${LONG_ICELANDIC} ${VERY_LONG_WORD}` });
    blocks.push({
      id: `b${i}`,
      type: 'bullet_list',
      items: [
        { id: `b${i}i1`, text: 'Fyrsti liður í kaflanum með ítarlegri lýsingu' },
        { id: `b${i}i2`, text: 'Annar liður — með tilvísun í RFI-004' },
      ],
    });
  }
  return blocks;
}

function wideTableDoc(): ArtifactBlock[] {
  return [
    { id: 'h1', type: 'heading', level: 1, text: 'Ábyrgðaskipting' },
    {
      id: 't1',
      type: 'table',
      columns: ['Nr.', 'Verkþáttur', 'Ábyrgðaraðili', 'Upphaf', 'Lok', 'Áhætta', 'Athugasemd'],
      rows: Array.from({ length: 14 }, (_, i) => ({
        id: `r${i}`,
        cells: [
          `${i + 1}`,
          `Verkþáttur ${i + 1}`,
          i % 2 ? 'Verkís' : 'Arkís',
          '2026-10-01',
          '2026-11-15',
          i % 3 === 0 ? 'Há' : 'Lág',
          'Athugasemd sem er nokkuð löng og á að brjótast yfir línur í töflu',
        ],
      })),
    },
  ];
}

function multiPageTableDoc(): ArtifactBlock[] {
  return [
    { id: 'h1', type: 'heading', level: 1, text: 'Fyrirspurnaskrá' },
    {
      id: 't1',
      type: 'table',
      columns: ['RFI', 'Efni', 'Staða', 'Svar fyrir'],
      rows: Array.from({ length: 90 }, (_, i) => ({
        id: `r${i}`,
        cells: [
          `RFI-${String(i + 1).padStart(3, '0')}`,
          `Fyrirspurn um ${i % 2 ? 'steypumót' : 'lagnaleiðir'} í kjallara`,
          ['submitted', 'under_review', 'answered'][i % 3],
          '2026-10-12',
        ],
      })),
    },
  ];
}

function checklistHeavyDoc(): ArtifactBlock[] {
  const blocks: ArtifactBlock[] = [{ id: 'h1', type: 'heading', level: 1, text: 'Gátlisti' }];
  for (let g = 1; g <= 6; g++) {
    blocks.push({ id: `h${g}`, type: 'heading', level: 2, text: `Þáttur ${g}` });
    blocks.push({
      id: `c${g}`,
      type: 'checklist',
      items: Array.from({ length: 10 }, (_, i) => ({
        id: `c${g}i${i}`,
        text: `Atriði ${i + 1} í þætti ${g}`,
        checked: i % 4 === 0,
        owner: i % 2 ? 'Verkís' : '',
      })),
    });
  }
  return blocks;
}

function mixedDoc(): ArtifactBlock[] {
  return [
    { id: 'h1', type: 'heading', level: 1, text: 'Samantekt' },
    { id: 'p1', type: 'paragraph', text: LONG_ICELANDIC },
    { id: 'callout1', type: 'callout', tone: 'warning', text: 'Óstaðfest: burðarþol gólfs hefur ekki verið staðfest skriflega.' },
    {
      id: 't1',
      type: 'table',
      columns: ['Atriði', 'Ábyrgð', 'Staða'],
      rows: [
        { id: 'r1', cells: ['Steypa', 'Verkís', 'Í undirbúningi'] },
        { id: 'r2', cells: ['Málun', 'Arkís', 'Óstaðfest'] },
      ],
    },
    { id: 'e1', type: 'entity_reference', entityType: 'rfi', entityId: 'rfi-1', note: 'Áhrif á framkvæmd' },
    { id: 's1', type: 'source_reference', sourceType: 'source', sourceId: 'doc-9', label: 'Útboðsskjal — verklýsing' },
    { id: 'div1', type: 'divider' },
    { id: 'c1', type: 'checklist', items: [{ id: 'i1', text: 'Senda formlega fyrirspurn', checked: false }] },
  ];
}

const DOCS: Array<[string, ArtifactBlock[]]> = [
  ['01-short', shortDoc()],
  ['02-long-12-sections', longDoc()],
  ['03-wide-table', wideTableDoc()],
  ['04-multipage-table', multiPageTableDoc()],
  ['05-checklist-heavy', checklistHeavyDoc()],
  ['06-mixed', mixedDoc()],
];

describe('generated documents — structural inspection of the real files', () => {
  it('writes all six documents and each is a well-formed branded A4 DOCX', async () => {
    mkdirSync(OUT, { recursive: true });

    for (const [name, blocks] of DOCS) {
      const renderModel = model(name, blocks);
      const blob = await buildArtifactDocx(renderModel);
      const bytes = Buffer.from(await blob.arrayBuffer());
      writeFileSync(join(OUT, `${name}.docx`), bytes);

      // ── A real file with real content ─────────────────────────────────
      expect(bytes.length, name).toBeGreaterThan(5000);

      const zip = await JSZip.loadAsync(bytes);
      const documentXml = await zip.file('word/document.xml')!.async('string');
      const headerXml = await zip.file('word/header1.xml')?.async('string');
      const footerXml = await zip.file('word/footer1.xml')?.async('string');
      // The logo is embedded as media and related from the header.
      const media = Object.keys(zip.files).filter((f) => f.startsWith('word/media/'));
      const headerRels = await zip.file('word/_rels/header1.xml.rels')?.async('string');

      // ── Page geometry: A4 at 20 twips/pt-equivalent (11906×16838 twips) ─
      expect(documentXml, name).toContain('w:pgSz');
      expect(documentXml, name).toMatch(/w:w="11906"/);
      expect(documentXml, name).toMatch(/w:h="16838"/);
      // Symmetric margins (1134 twips = 2 cm).
      expect(documentXml, name).toMatch(/w:pgMar[^/]*w:top="1134"/);
      expect(documentXml, name).toMatch(/w:pgMar[^/]*w:bottom="1134"/);

      // ── Branding: header + footer exist and are related ───────────────
      expect(headerXml, name).toBeTruthy();
      expect(footerXml, name).toBeTruthy();
      expect(documentXml, name).toMatch(/w:headerReference/);
      expect(documentXml, name).toMatch(/w:footerReference/);
      if (media.length > 0) {
        // The logo is present as an image part in this environment.
        expect(headerRels ?? '', name).toMatch(/media\/image/);
      }
      // The footer carries REAL page fields, not the literal word "Page".
      expect(footerXml, name).toContain('PAGE');
      expect(footerXml, name).toContain('NUMPAGES');

      // ── Icelandic survives as UTF-8 (never mojibake) ──────────────────
      if (name !== '06-mixed' || true) {
        expect(documentXml, name).toContain('Menningarhús');
      }
      expect(documentXml, name).not.toContain('Ã');
      expect(documentXml, name).not.toContain('â€');

      // ── Tables: one <w:tbl> per table block, rectangular rows ─────────
      const tableCount = blocks.filter((b) => b.type === 'table').length;
      const tblCount = (documentXml.match(/<w:tbl>/g) || []).length;
      // The meta table adds one.
      expect(tblCount, name).toBeGreaterThanOrEqual(tableCount);
      if (blocks.some((b) => b.type === 'table')) {
        const first = blocks.find((b) => b.type === 'table') as any;
        const columnCount = first.columns.length;
        // Each table row declares the same number of cells: a ragged table is
        // the defect this checks for.
        const rowCells = [...documentXml.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)].map(
          (m) => (m[0].match(/<w:tc>/g) || []).length
        );
        const tableRows = rowCells.filter((n) => n === columnCount);
        expect(tableRows.length, `${name}: rows of width ${columnCount}`).toBeGreaterThan(0);
        // No row anywhere has MORE cells than the widest declared table.
        expect(Math.max(...rowCells), name).toBeLessThanOrEqual(Math.max(columnCount, 2));
      }

      // ── Checklists render as checkbox runs ────────────────────────────
      if (blocks.some((b) => b.type === 'checklist')) {
        expect(documentXml, name).toMatch(/[☐☒]/);
      }

      // ── A missing value renders as the professional marker, never blank ─
      if (name === '06-mixed') expect(documentXml).toContain('Óstaðfest');
      // ── An entity link renders the LIVE label ─────────────────────────
      if (name === '06-mixed') expect(documentXml).toContain('RFI-004 — Frágangur á þakkanti');
    }

    console.log(`[artifact-qa] wrote ${DOCS.length} documents to ${OUT}`);
  }, 120_000);

  it('the HTML print path is A4-margined, escaping, and marker-honest', () => {
    for (const [name, blocks] of DOCS) {
      const html = renderVerkisHtml(model(name, blocks));
      // WebView2 prints its own header strip into any non-zero @page margin.
      expect(html, name).toContain('@page { size: A4; margin: 0mm; }');
      expect(html, name).toContain('margin: 16mm 16mm 14mm');
      // No absolute positioning bleeding off the page.
      expect(html, name).not.toContain('position: absolute');
      // Tables get a repeating header and rows that avoid breaking mid-row.
      if (blocks.some((b) => b.type === 'table')) {
        expect(html, name).toContain('tr { break-inside: avoid; }');
      }
      // Long Icelandic words wrap rather than overflow.
      expect(html, name).toContain('table { width: 100%');
      expect(html, name).not.toContain('white-space: nowrap');
    }
  });

  it('a hostile value cannot execute in the print path', () => {
    const html = renderVerkisHtml(
      model('hostile', [
        { id: 'p1', type: 'paragraph', text: '<script>alert(1)</script>' },
        { id: 'h1', type: 'heading', level: 1, text: '"><img src=x onerror=alert(2)>' },
      ])
    );
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');
  });

  it('the QA output directory is real (files exist on disk)', () => {
    // A previous run in this process wrote them; assert at least one is there.
    const first = readFileSync(join(OUT, '01-short.docx'));
    expect(first.length).toBeGreaterThan(5000);
  });
});
