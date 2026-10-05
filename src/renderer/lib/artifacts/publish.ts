/**
 * Publishing: an artifact revision becomes a formal Verkís document.
 *
 * The pipeline, and what owns each step:
 *
 *   structured artifact  →  render model (live labels, `Óstaðfest` markers)
 *                        →  branded DOCX bytes (the `docx` library; the same
 *                           toolchain and livery the change-order documents use)
 *                        →  ONE Rust transaction (`artifact_publish_commit`):
 *                           the file on disk (never over an existing one), the
 *                           searchable `knowledge_base_documents` row, the
 *                           `artifact_publications` record and the status —
 *                           all four or none
 *                        →  READ BACK the artifact and verify the link
 *                        →  only then a verified confirmation
 *
 * 3.69.0 ran the persistence as four separate IPC calls and, when a later one
 * failed, reported "Nothing was changed." with a file (and sometimes a document
 * row) already on disk; a read-back failure after the record committed said the
 * same about an artifact already marked published. The transaction removes both
 * lies: a failure before the commit really changed nothing, and after the commit
 * the outcome is reported as what it is.
 *
 * Publishing is a WRITE, and it is treated like one everywhere: the executor's
 * write ledger classifies it, the write envelope can refuse it, a Frozen or
 * Closed project refuses it, and the outcome is never announced until the
 * read-back proves it.
 */

import {
  AlignmentType,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import verkisLogoUrl from '../../assets/verkis-logo.png';
import { tauriAdapter } from '../tauriAdapter';
import { artifactService, type ArtifactDetail, type SourceManifestEntry } from './service';
import { type ArtifactBlock, blocksToPlainText } from './blocks';
import {
  buildRenderModel,
  linkLabel,
  type ArtifactRenderModel,
  type RenderSection,
} from './renderModel';
import { visualPresentationDataUrl } from './visualEvidence';
import {
  formatQualityIssues,
  runArtifactQualityGate,
  type ArtifactQualityDeclaration,
} from './qualityGate';

const NAVY = '2E4F6E';
const GREY = '64748B';
const RED = 'C8102E';
const NUMBERING_REF = 'artifact-numbered';

export interface PublishInput {
  artifactId: string;
  /** Which format to produce. DOCX is the stored format; 'pdf' prints. */
  format?: 'docx';
  language?: 'is' | 'en';
  createdBy?: string;
  /**
   * The formal work product's structured declaration, when the caller holds it
   * (per-finding certainty, evidence basis and citations). Omitted in ordinary
   * publishing, where the quality gate projects the document's own citation
   * blocks and manifest — see `qualityGate.ts`. It can only ever TIGHTEN the
   * gate, never bypass it: a populated declaration replaces the projection and
   * is validated whole.
   */
  quality?: ArtifactQualityDeclaration;
}

export interface PublishOutcome {
  ok: boolean;
  /** The record as stored — present only when `ok`. */
  publication?: {
    id: string;
    documentRevision: string;
    revisionNumber: number;
    fileName: string;
    libraryPath: string;
    documentId: string;
    bytes: number;
  };
  /**
   * What happened, in the user's words. A failure that changed nothing ends
   * with the `wasApplied()` contract sentence; a failure AFTER the commit says
   * exactly what is stored instead.
   */
  message: string;
  /** True when the formal document IS stored even though `ok` is false. */
  committed?: boolean;
  detail?: ArtifactDetail;
}

// ── Text hygiene ─────────────────────────────────────────────────────────────

/**
 * Characters XML 1.0 cannot carry. Pasted Word text brings vertical tabs and
 * form feeds; a JSON string can carry a lone surrogate. Written raw into
 * `document.xml`, any of them makes Word refuse to open the file ("unreadable
 * content") — the formal document is lost to a character nobody can see. They
 * are removed; everything else is kept verbatim (the `docx` library escapes
 * `& < > "`).
 */
const XML_INVALID = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(11)}${String.fromCharCode(12)}${String.fromCharCode(14)}-${String.fromCharCode(31)}\\uFFFE\\uFFFF]|[\\uD800-\\uDBFF](?![\\uDC00-\\uDFFF])|(?<![\\uD800-\\uDBFF])[\\uDC00-\\uDFFF]`,
  'g'
);

export function xmlSafe(text: unknown): string {
  return String(text ?? '').replace(XML_INVALID, '');
}

// ── Fonts / livery helpers ───────────────────────────────────────────────────

function run(text: string, opts: Partial<{ bold: boolean; italics: boolean; color: string; size: number }> = {}) {
  return new TextRun({
    text: xmlSafe(text),
    bold: opts.bold,
    italics: opts.italics,
    color: opts.color,
    size: opts.size,
    font: 'Calibri',
  });
}

/**
 * A paragraph's text as runs, with the user's own line breaks kept. A `\n`
 * inside a single `w:t` is whitespace to Word, so a multi-line paragraph used
 * to print as one run-on line.
 */
function runsWithBreaks(text: string, opts: Parameters<typeof run>[1] = {}): TextRun[] {
  const lines = xmlSafe(text).split(/\r?\n/);
  return lines.map(
    (line, index) =>
      new TextRun({
        text: line,
        break: index > 0 ? 1 : undefined,
        bold: opts?.bold,
        italics: opts?.italics,
        color: opts?.color,
        size: opts?.size,
        font: 'Calibri',
      })
  );
}

async function loadLogo(): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  try {
    const res = await fetch(verkisLogoUrl);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    // PNG IHDR: width/height at bytes 16..24.
    const view = new DataView(buf);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    if (!width || !height || bytes.length < 100) return null;
    const targetHeight = 32;
    return { bytes, width: Math.round((width / height) * targetHeight), height: targetHeight };
  } catch {
    return null;
  }
}

function sanitiseFileStem(name: string): string {
  // Path separators, Windows-reserved characters and control characters. Rust
  // sanitises again and appends the label and extension itself, so the stem is
  // cut here WITHOUT them — a long title can no longer lose its ".docx".
  const controlChars = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(31)}]`, 'g');
  return String(name ?? '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(controlChars, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
    .trim();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** The document revision label this publication will carry. Derived the same
 * way Rust derives it (count + 1); Rust re-derives it inside the transaction and
 * refuses the commit if the two disagree. */
export function nextDocumentRevision(publications: unknown[]): string {
  return pad2(publications.length + 1);
}

// ── DOCX build ───────────────────────────────────────────────────────────────

const HEADING_FOR_LEVEL = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
const HEADING_SIZE = [28, 24, 22];

/** The presentation image a visual block embeds, or null when it cannot be
 * embedded. `publishArtifact` refuses before this is called; the null branch is
 * a belt-and-braces marker so a future caller can never silently drop evidence. */
function visualImageBytes(model: ArtifactRenderModel, blockId: string): {
  bytes: Uint8Array;
  type: 'png' | 'jpg';
  width: number;
  height: number;
} | null {
  const state = model.visuals?.get(blockId);
  if (!state || state.kind !== 'ok') return null;
  const dataUrl = visualPresentationDataUrl(state.resolution);
  const presentation = state.resolution.presentation;
  if (!dataUrl || !presentation?.base64) return null;
  try {
    const binary = atob(presentation.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    // `docx`'s ImageRun names JPEG "jpg"; the resolver's presentation format
    // label stays "jpeg" for the data URL and the app's own vocabulary.
    return {
      bytes,
      type: presentation.format === 'png' ? 'png' : 'jpg',
      width: presentation.width,
      height: presentation.height,
    };
  } catch {
    return null;
  }
}

/**
 * The DOCX size of one embedded image: fit inside the A4 text column
 * (17 cm ≈ 642 px at 96 dpi) and a page-height bound, aspect ratio preserved.
 * Deterministic; the model never lays out pages.
 */
const VISUAL_MAX_WIDTH_PX = 500;
const VISUAL_MAX_HEIGHT_PX = 600;

function visualDisplaySize(width: number, height: number): { width: number; height: number } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const scale = Math.min(1, VISUAL_MAX_WIDTH_PX / w, VISUAL_MAX_HEIGHT_PX / h);
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
}

function blockParagraphs(
  block: ArtifactBlock,
  model: ArtifactRenderModel,
  nextListInstance: () => number
): Array<Paragraph | Table> {
  const is = model.language === 'is';
  const notStated = is ? 'Óstaðfest' : 'Not stated';
  switch (block.type) {
    case 'heading': {
      const level = Math.min(3, Math.max(1, block.level)) - 1;
      return [
        new Paragraph({
          heading: HEADING_FOR_LEVEL[level],
          keepNext: true,
          keepLines: true,
          spacing: { before: 200, after: 80 },
          children: [run(block.text, { bold: true, color: NAVY, size: HEADING_SIZE[level] })],
        }),
      ];
    }
    case 'paragraph':
      return [new Paragraph({ spacing: { after: 120 }, children: runsWithBreaks(block.text) })];
    case 'bullet_list':
      return block.items.map(
        (i) => new Paragraph({ bullet: { level: 0 }, spacing: { after: 40 }, children: runsWithBreaks(i.text) })
      );
    case 'numbered_list': {
      // A numbered list IS its order — a sequence of work steps. 3.69.0 rendered
      // it with bullets, so "1. rafmagnsrof 2. einangrun" lost its numbers in the
      // formal document. Each list restarts at 1 (its own numbering instance).
      const instance = nextListInstance();
      return block.items.map(
        (i) =>
          new Paragraph({
            numbering: { reference: NUMBERING_REF, level: 0, instance },
            spacing: { after: 40 },
            children: runsWithBreaks(i.text),
          })
      );
    }
    case 'checklist':
      return block.items.map((item) => {
        const meta = [item.owner ?? '', item.dueDate ?? ''].filter((v) => String(v).trim()).join(' · ');
        return new Paragraph({
          spacing: { after: 60 },
          keepLines: true,
          children: [
            run(`${item.checked ? '☒' : '☐'} `, { bold: true }),
            ...runsWithBreaks(item.text),
            ...(meta ? [run(`  (${meta})`, { color: GREY, size: 18 })] : []),
          ],
        });
      });
    case 'table': {
      // Wide tables get a smaller face so long Icelandic words wrap inside the
      // cell rather than splitting letter by letter.
      const size = block.columns.length > 5 ? 16 : block.columns.length > 3 ? 18 : undefined;
      const header = new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: block.columns.map(
          (c) =>
            new TableCell({
              shading: { type: ShadingType.CLEAR, fill: NAVY },
              children: [new Paragraph({ children: [run(c, { bold: true, color: 'FFFFFF', size })] })],
            })
        ),
      });
      const rows = block.rows.map(
        (row) =>
          new TableRow({
            cantSplit: true,
            children: row.cells.map(
              (cell) =>
                new TableCell({
                  children: [
                    new Paragraph({
                      children: String(cell ?? '').trim()
                        ? runsWithBreaks(String(cell), { size })
                        : [run(notStated, { italics: true, color: GREY, size })],
                    }),
                  ],
                })
            ),
          })
      );
      return [
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          margins: CELL_MARGINS,
          rows: [header, ...rows],
        }),
        new Paragraph({ spacing: { after: 120 }, children: [] }),
      ];
    }
    case 'callout':
      return [
        new Paragraph({
          spacing: { before: 80, after: 140 },
          border: {
            left: { style: 'single', size: 18, color: block.tone === 'attention' ? RED : block.tone === 'warning' ? 'D97706' : NAVY, space: 6 },
          },
          children: runsWithBreaks(block.text, { italics: block.tone !== 'attention' }),
        }),
      ];
    case 'divider':
      return [new Paragraph({ spacing: { before: 80, after: 80 }, border: { bottom: { style: 'single', size: 6, color: 'E2E8F0', space: 1 } }, children: [] })];
    case 'entity_reference':
      return [
        new Paragraph({
          spacing: { after: 80 },
          children: [
            run(`→ ${linkLabel(block, model)}`, { color: NAVY }),
            ...(block.note ? [run(` — ${block.note}`, { color: GREY })] : []),
          ],
        }),
      ];
    case 'source_reference':
      return [
        new Paragraph({
          spacing: { after: 80 },
          children: [
            run(`↳ ${linkLabel(block, model)}`, { color: NAVY }),
            ...(block.note ? [run(` — ${block.note}`, { color: GREY })] : []),
          ],
        }),
      ];
    case 'visual_evidence': {
      // The image itself, then its label/caption. The renderer owns format,
      // size, aspect ratio and margins; the model owns nothing here.
      const is = model.language === 'is';
      const image = visualImageBytes(model, block.id);
      const label = String(block.viewLabel ?? '').trim();
      const caption = String(block.caption ?? '').trim();
      const labelLine = [label, caption !== label ? caption : ''].filter(Boolean).join(' — ');
      if (!image) {
        // Reachable only if a caller skips the publish-time refusal — the
        // marker keeps a missing image VISIBLE instead of silently absent.
        return [
          new Paragraph({
            spacing: { after: 100 },
            children: [run(is ? 'Myndin er ekki tiltæk í þessu skjali.' : 'The image is not available in this document.', { italics: true, color: GREY })],
          }),
        ];
      }
      const size = visualDisplaySize(image.width, image.height);
      return [
        new Paragraph({
          spacing: { before: 100, after: 40 },
          keepNext: true,
          keepLines: true,
          alignment: AlignmentType.CENTER,
          children: [
            new ImageRun({
              data: image.bytes,
              transformation: { width: size.width, height: size.height },
              type: image.type,
            }),
          ],
        }),
        ...(labelLine
          ? [
              new Paragraph({
                spacing: { after: 160 },
                keepLines: true,
                alignment: AlignmentType.CENTER,
                children: [run(labelLine, { color: GREY, size: 18, italics: true })],
              }),
            ]
          : [new Paragraph({ spacing: { after: 160 }, children: [] })]),
      ];
    }
    default:
      return [];
  }
}

/** Cell padding (twips). Without it Word prints text flush against the rules. */
const CELL_MARGINS = { top: 30, bottom: 30, left: 80, right: 80 };

export async function buildArtifactDocx(model: ArtifactRenderModel): Promise<Blob> {
  const is = model.language === 'is';
  const logo = await loadLogo();
  let listInstance = 0;
  const nextListInstance = () => ++listInstance;

  const metaTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    margins: CELL_MARGINS,
    rows: [
      [is ? 'Verkefni' : 'Project', `${model.projectName}${model.projectNr ? ` (${model.projectNr})` : ''}`],
      [is ? 'Skjalagerð' : 'Document type', model.artifactTypeLabel],
      [
        is ? 'Útgáfa' : 'Revision',
        model.documentRevision
          ? `${model.documentRevision} (${is ? 'byggt á vinnsluútgáfu' : 'from draft revision'} ${model.revisionNumber})`
          : `${is ? 'Vinnsluútgáfa' : 'Draft revision'} ${model.revisionNumber}`,
      ],
      [is ? 'Dagsetning' : 'Date', model.date],
    ].map(
      ([k, v]) =>
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
              children: [new Paragraph({ children: [run(k, { bold: true })] })],
            }),
            new TableCell({ children: [new Paragraph({ children: [run(v || (is ? 'Óstaðfest' : 'Not stated'))] })] }),
          ],
        })
    ),
  });

  const body: Array<Paragraph | Table> = [
    new Paragraph({ spacing: { after: 40 }, keepNext: true, children: [run(model.title, { bold: true, color: NAVY, size: 36 })] }),
    new Paragraph({ spacing: { after: 200 }, children: [run(model.artifactTypeLabel, { color: GREY, size: 24 })] }),
    metaTable,
    new Paragraph({ children: [] }),
  ];

  for (const section of model.sections) {
    if (section.heading) {
      // The section keeps its OWN level: a level-2 subsection rendered as a
      // level-1 heading flattened the plan's hierarchy in the formal document.
      const level = Math.min(3, Math.max(1, section.level || 1)) - 1;
      body.push(
        new Paragraph({
          heading: HEADING_FOR_LEVEL[level],
          keepNext: true,
          keepLines: true,
          spacing: { before: level === 0 ? 260 : 180, after: level === 0 ? 100 : 60 },
          border: level === 0 ? { bottom: { style: 'single', size: 8, color: 'CBD5E1', space: 3 } } : undefined,
          children: [run(section.heading, { bold: true, color: NAVY, size: HEADING_SIZE[level] })],
        })
      );
    }
    if (section.empty) {
      // An empty section says so rather than printing a bare heading — but a
      // chapter whose content is in its subsections is not empty.
      body.push(
        new Paragraph({
          spacing: { after: 120 },
          children: [run(is ? 'Ekkert skráð í þennan kafla.' : 'Nothing recorded in this section.', { italics: true, color: GREY })],
        })
      );
    }
    for (const block of section.blocks) {
      body.push(...blockParagraphs(block, model, nextListInstance));
    }
  }

  if (model.sourceManifest.length) {
    body.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        keepNext: true,
        spacing: { before: 300, after: 80 },
        children: [run(is ? 'Heimildir' : 'Sources', { bold: true, color: NAVY })],
      }),
      new Paragraph({
        children: [
          run(
            `${is ? 'Skjalið er byggt á' : 'Built from'} ${model.sourceManifest.length} ${
              is ? 'færslum í verkefninu (sjá vinnsluútgáfu' : 'project records (see draft revision'
            } ${model.revisionNumber}).`,
            { color: GREY, size: 18 }
          ),
        ],
      })
    );
  }

  const doc = new Document({
    creator: 'Verkís',
    title: xmlSafe(model.title),
    description: xmlSafe(model.artifactTypeLabel),
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 22 } },
      },
    },
    numbering: {
      config: [
        {
          reference: NUMBERING_REF,
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: '%1.',
              alignment: AlignmentType.START,
              style: { paragraph: { indent: { left: 540, hanging: 300 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                border: { bottom: { style: 'single', size: 12, color: NAVY, space: 4 } },
                children: [
                  ...(logo
                    ? [
                        new ImageRun({
                          data: logo.bytes,
                          transformation: { width: logo.width, height: logo.height },
                          type: 'png',
                        }),
                        run('   '),
                      ]
                    : [run('VERKÍS   ', { bold: true, color: NAVY, size: 24 })]),
                  run(`${model.projectName}${model.projectNr ? ` · ${model.projectNr}` : ''}`, { color: GREY, size: 18 }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                border: { top: { style: 'single', size: 4, color: 'E2E8F0', space: 4 } },
                children: [
                  run(`${model.title}${model.documentRevision ? ` · ${model.documentRevision}` : ''} · ${model.date}      `, {
                    color: GREY,
                    size: 16,
                  }),
                  run(`${is ? 'Blaðsíða' : 'Page'} `, { color: GREY, size: 16 }),
                  new TextRun({ children: [PageNumber.CURRENT], color: GREY, size: 16, font: 'Calibri' }),
                  run(' / ', { color: GREY, size: 16 }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], color: GREY, size: 16, font: 'Calibri' }),
                ],
              }),
            ],
          }),
        },
        children: body,
      },
    ],
  });

  return Packer.toBlob(doc);
}

// ── The publish flow ─────────────────────────────────────────────────────────

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** The project's document library — the linked knowledge base, or one created
 * for the purpose (and linked) when the project has none. */
async function libraryKbFor(projectId: string, projectName: string): Promise<{ id: string; created: boolean }> {
  // `project_get_linked_knowledge_bases` takes `id` (the PROJECT id) — not
  // `projectId`. Passing the wrong key threw, the catch below quietly treated
  // the project as having no library, and EVERY publish created a new
  // "Skjöl — …" knowledge base instead of filing into the project's own.
  const linked = await tauriAdapter
    .invoke<any[]>('project_get_linked_knowledge_bases', { id: projectId })
    .catch(() => []);
  if (Array.isArray(linked) && linked.length) {
    const id = linked[0].id ?? linked[0].knowledgeBaseId ?? linked[0].knowledge_base_id;
    if (id) return { id, created: false };
  }
  const kb = await tauriAdapter.invoke<any>('knowledgebase_create', {
    data: {
      name: `Skjöl — ${sanitiseFileStem(projectName) || 'Verkefni'}`,
      description: 'Skjöl búin til úr Atlas-vinnslum (frumgögn og formleg skjöl).',
    },
  });
  const id = kb?.id;
  if (!id) throw new Error('Could not create the project document library.');
  try {
    await tauriAdapter.invoke('project_link_knowledge_base', { projectId, knowledgeBaseId: id });
  } catch (error) {
    // An unlinked library is invisible from the project — never leave one.
    await discardCreatedLibrary(id);
    throw error;
  }
  return { id, created: true };
}

/** A library created for a publication that then failed must not outlive it. */
async function discardCreatedLibrary(kbId: string): Promise<void> {
  await tauriAdapter.invoke('knowledgebase_delete', { id: kbId }).catch(() => undefined);
}

export async function publishArtifact(input: PublishInput): Promise<PublishOutcome> {
  const language = input.language ?? 'is';
  const is = language === 'is';
  const source = await artifactService.getDocument(input.artifactId);
  if (!source) {
    return { ok: false, message: `No artifact with id "${input.artifactId}" exists. Nothing was changed.` };
  }
  const { detail, document } = source;

  // ── Formal Work Product quality gate (v3.79.20) ───────────────────────────
  // The canonical finalization boundary: a formal document becomes published
  // here. The deterministic validator runs BEFORE anything is rendered or
  // committed, so a candidate that upgrades uncertainty, cites untraceable
  // evidence or carries an unused manifest is refused as a published formal work
  // product. A draft/working revision is unaffected — only formal publication is
  // gated — and the failure writes nothing.
  const quality = runArtifactQualityGate(
    { blocks: document.blocks, sourceManifest: detail.revision.sourceManifest },
    input.quality
  );
  if (!quality.passed) {
    return { ok: false, message: formatQualityIssues(quality, is) };
  }

  const project = await tauriAdapter
    .invoke<any>('project_get', { id: detail.summary.projectId })
    .catch(() => null);

  const existingPublications = await artifactService.listPublications(input.artifactId).catch(() => []);
  const documentRevision = nextDocumentRevision(existingPublications);

  const model = await buildRenderModel({
    summary: detail.summary,
    revision: detail.revision,
    project: project ? { id: project.id, name: project.name, projectNr: project.projectNr } : null,
    blocks: document.blocks,
    language,
    documentRevision,
  });

  // 3.79.0 — image evidence is part of the record. If any visual block cannot
  // be embedded (missing, changed, foreign project), the formal document is
  // REFUSED before anything is rendered: for contractor-facing evidence a
  // silently incomplete publication is worse than no publication at all. This
  // is the acceptance contract's chosen policy (§10), proved by test.
  const blockedVisual = [...(model.visuals ?? new Map<string, never>())].find(([, state]) => state.kind !== 'ok');
  if (blockedVisual) {
    const state = blockedVisual[1];
    const reason =
      state.kind === 'unavailable'
        ? state.reason
        : is
          ? 'innihald myndarinnar hefur breyst síðan þessi útgáfa var gerð'
          : 'the source image has changed since this revision recorded it';
    return {
      ok: false,
      message: is
        ? `Útgáfa stöðvuð: ekki er hægt að setja myndgögn úr þessu skjali inn í formlega skjalið (${reason}). Nothing was changed.`
        : `Publication stopped: image evidence in this document cannot be embedded (${reason}). Nothing was changed.`,
    };
  }

  // 1. Bytes — nothing is written if rendering fails.
  let bytes: Uint8Array;
  try {
    const blob = await buildArtifactDocx(model);
    bytes = new Uint8Array(await blob.arrayBuffer());
  } catch (error) {
    return {
      ok: false,
      message: `The document could not be rendered (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
    };
  }

  // 2. The project's document library.
  let kbId: string;
  let kbCreated = false;
  try {
    const kb = await libraryKbFor(detail.summary.projectId, model.projectName);
    kbId = kb.id;
    kbCreated = kb.created;
  } catch (error) {
    return {
      ok: false,
      message: `The project document library could not be prepared (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
    };
  }

  // 3. ONE transaction: file + document row + publication + status.
  let committed: Awaited<ReturnType<typeof artifactService.publishCommit>>;
  try {
    committed = await artifactService.publishCommit({
      artifactId: detail.summary.id,
      revisionId: detail.revision.id,
      knowledgeBaseId: kbId,
      expectedDocumentRevision: documentRevision,
      fileStem: sanitiseFileStem(`${model.title} — ${model.artifactTypeLabel}`) || 'Skjal',
      format: 'docx',
      base64Content: bytesToBase64(bytes),
      // The filed row is searchable by what the document SAYS, not by its title
      // alone — Atlas is asked about published plans.
      documentContent: `${model.title} — ${model.artifactTypeLabel}\n\n${blocksToPlainText(document.blocks)}`,
      metadata: { createdAt: Date.now(), publishedBy: input.createdBy ?? 'user' },
    });
  } catch (error) {
    if (kbCreated) await discardCreatedLibrary(kbId);
    const reason = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      // Rust's own sentences already end "Nothing was published."; the
      // contract sentence is added so every reader of `wasApplied()` agrees.
      message: `${reason.replace(/\s*Nothing was published[^.]*\.?/i, '').trim()} Nothing was changed.`,
    };
  }

  const publication = committed.publication;
  const published = {
    id: publication.id,
    documentRevision: publication.documentRevision,
    revisionNumber: publication.revisionNumber,
    fileName: committed.fileName,
    libraryPath: committed.libraryPath,
    documentId: committed.documentId,
    bytes: Number(publication.bytes),
  };

  // 4. READ BACK — the only thing that makes the confirmation true.
  const verified = await artifactService.get(detail.summary.id).catch(() => null);
  const linkOk =
    verified?.summary.publishedDocumentId === committed.documentId &&
    verified.publications.some((p) => p.id === publication.id && p.revisionId === detail.revision.id);
  if (!linkOk) {
    // The transaction COMMITTED — the document exists. Saying "nothing was
    // changed" here would be the exact lie this flow exists to prevent, so the
    // message states what is stored and that the link could not be confirmed.
    return {
      ok: false,
      committed: true,
      publication: published,
      message: is
        ? `Skjalið ${publication.documentRevision} var vistað í skjalasafn verkefnisins (${committed.fileName}), en ekki tókst að staðfesta tenginguna við vinnuskjalið. Athugaðu skjalasafnið.`
        : `Document ${publication.documentRevision} was filed in the project library (${committed.fileName}), but its link to the work product could not be confirmed. Check the document library.`,
      detail: verified ?? undefined,
    };
  }

  return {
    ok: true,
    publication: published,
    message:
      `${is ? 'Skjalið var gefið út' : 'Document published'} — ${publication.documentRevision} ` +
      `(${is ? 'vinnsluútgáfa' : 'draft revision'} ${detail.revision.revisionNumber}).` +
      (kbCreated ? (is ? ' Verkefnaskjalasafn var stofnað.' : ' A project document library was created.') : ''),
    detail: verified ?? undefined,
  };
}

export interface ExportPublicationOutcome {
  ok: boolean;
  cancelled?: boolean;
  message: string;
  path?: string;
}

/**
 * Save a copy of an already-published document to a location the user picks,
 * via the OS save dialog.
 *
 * `publishArtifact` files the DOCX into the app's own internal document
 * library with no UI path back out to it — this is that path. It never
 * re-renders: Rust reads the EXACT bytes already on disk for this
 * publication, so what lands on the user's chosen path is byte-identical to
 * the filed "01"/"02" document, not a fresh render that could drift from it.
 */
export async function exportArtifactPublication(
  publicationId: string,
  language: 'is' | 'en' = 'is'
): Promise<ExportPublicationOutcome> {
  const is = language === 'is';
  try {
    const result = await tauriAdapter.invoke<{ success: boolean; cancelled?: boolean; path?: string }>(
      'artifact_publication_export',
      { publicationId }
    );
    if (result?.cancelled) {
      return { ok: false, cancelled: true, message: is ? 'Hætt við að vista.' : 'Save cancelled.' };
    }
    if (!result?.success) {
      return { ok: false, message: is ? 'Ekki tókst að vista skjalið.' : 'Could not save the document.' };
    }
    return {
      ok: true,
      path: result.path,
      message: is ? `Skjalið var vistað: ${result.path}` : `Document saved: ${result.path}`,
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export type { ArtifactRenderModel, RenderSection };
export type { ArtifactDetail, SourceManifestEntry };
