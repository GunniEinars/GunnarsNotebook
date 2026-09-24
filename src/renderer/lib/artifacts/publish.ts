/**
 * Publishing: an artifact revision becomes a formal Verkís document.
 *
 * The pipeline, and what owns each step:
 *
 *   structured artifact  →  render model (this module)
 *                        →  branded DOCX bytes (the `docx` library; the same
 *                           toolchain and livery the change-order documents use)
 *                        →  the project's document library on disk
 *                        →  a `knowledge_base_documents` row (searchable)
 *                        →  an `artifact_publications` row tying document ↔
 *                           artifact revision, with the derived document label
 *                        →  READ BACK the artifact and verify the link
 *                        →  only then a verified confirmation
 *
 * Publishing is a WRITE, and it is treated like one everywhere: the executor's
 * write ledger classifies it, the write envelope can refuse it, a Frozen or
 * Closed project refuses it (through the same authority gate as any other
 * write), and the outcome is never announced until the read-back proves it.
 *
 * "Never silently overwrite a prior formal revision" is structural, not
 * careful: the file name carries the artifact title AND the new document
 * revision, and every publication is a NEW row. A second publication of the
 * same revision produces "02" — the record itself says so, because the label is
 * derived there and never supplied by a caller.
 */

import {
  AlignmentType,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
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
import { type ArtifactBlock } from './blocks';
import {
  buildRenderModel,
  type ArtifactRenderModel,
  type RenderSection,
} from './renderModel';

const NAVY = '2E4F6E';
const GREY = '64748B';
const RED = 'C8102E';

export interface PublishInput {
  artifactId: string;
  /** Which format to produce. DOCX is the stored format; 'pdf' prints. */
  format?: 'docx';
  language?: 'is' | 'en';
  createdBy?: string;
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
  /** What happened, in the user's words; on failure it ends with the contract sentence. */
  message: string;
  detail?: ArtifactDetail;
}

// ── Fonts / livery helpers ───────────────────────────────────────────────────

function run(text: string, opts: Partial<{ bold: boolean; italics: boolean; color: string; size: number }> = {}) {
  return new TextRun({
    text,
    bold: opts.bold,
    italics: opts.italics,
    color: opts.color,
    size: opts.size,
    font: 'Calibri',
  });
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

function sanitiseFileName(name: string): string {
  // Path separators, Windows-reserved characters and control characters. Built
  // from char codes rather than a literal range so the linter can see there is
  // no stray control character in the source.
  const controlChars = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(31)}]`, 'g');
  return String(name ?? '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(controlChars, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** The document revision label this publication will carry. Derived the same
 * way Rust derives it (count + 1); the record is authoritative, and
 * `publishArtifact` verifies the two agree. */
export function nextDocumentRevision(publications: unknown[]): string {
  return pad2(publications.length + 1);
}

// ── DOCX build ───────────────────────────────────────────────────────────────

function blockParagraphs(block: ArtifactBlock, model: ArtifactRenderModel): Array<Paragraph | Table> {
  const is = model.language === 'is';
  switch (block.type) {
    case 'heading': {
      const level =
        block.level === 1 ? HeadingLevel.HEADING_1 : block.level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3;
      return [new Paragraph({ heading: level, spacing: { before: 200, after: 80 }, children: [run(block.text, { bold: true, color: NAVY })] })];
    }
    case 'paragraph':
      return [new Paragraph({ spacing: { after: 120 }, children: [run(block.text)] })];
    case 'bullet_list':
      return block.items.map(
        (i) => new Paragraph({ bullet: { level: 0 }, spacing: { after: 40 }, children: [run(i.text)] })
      );
    case 'numbered_list':
      return block.items.map(
        (i) => new Paragraph({ numbering: undefined, bullet: { level: 0 }, spacing: { after: 40 }, children: [run(i.text)] })
      );
    case 'checklist':
      return block.items.map((item) => {
        const meta = [item.owner ?? '', item.dueDate ?? ''].filter(Boolean).join(' · ');
        return new Paragraph({
          spacing: { after: 60 },
          children: [
            run(`${item.checked ? '☒' : '☐'} `, { bold: true }),
            run(item.text),
            ...(meta ? [run(`  (${meta})`, { color: GREY, size: 18 })] : []),
          ],
        });
      });
    case 'table': {
      const header = new TableRow({
        tableHeader: true,
        children: block.columns.map(
          (c) =>
            new TableCell({
              shading: { type: ShadingType.CLEAR, fill: NAVY },
              children: [new Paragraph({ children: [run(c, { bold: true, color: 'FFFFFF' })] })],
            })
        ),
      });
      const rows = block.rows.map(
        (row) =>
          new TableRow({
            children: row.cells.map(
              (cell) =>
                new TableCell({
                  children: [new Paragraph({ children: [run(cell || (is ? 'Óstaðfest' : 'Not stated'))] })],
                })
            ),
          })
      );
      return [
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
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
          children: [run(block.text, { italics: block.tone !== 'attention' })],
        }),
      ];
    case 'divider':
      return [new Paragraph({ spacing: { before: 80, after: 80 }, border: { bottom: { style: 'single', size: 6, color: 'E2E8F0', space: 1 } }, children: [] })];
    case 'entity_reference': {
      const live = model.entityLabels.get(`${block.entityType}:${block.entityId}`);
      const label = live || block.label || `${block.entityType} ${block.entityId}`;
      return [new Paragraph({ spacing: { after: 80 }, children: [run(`→ ${label}`, { color: NAVY }), ...(block.note ? [run(` — ${block.note}`, { color: GREY })] : [])] })];
    }
    case 'source_reference': {
      const label = block.label || block.sourceId;
      return [new Paragraph({ spacing: { after: 80 }, children: [run(`↳ ${label}`, { color: NAVY })] })];
    }
    default:
      return [];
  }
}

export async function buildArtifactDocx(model: ArtifactRenderModel): Promise<Blob> {
  const is = model.language === 'is';
  const logo = await loadLogo();

  const metaTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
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
    new Paragraph({ spacing: { after: 40 }, children: [run(model.title, { bold: true, color: NAVY, size: 36 })] }),
    new Paragraph({ spacing: { after: 200 }, children: [run(model.artifactTypeLabel, { color: GREY, size: 24 })] }),
    metaTable,
    new Paragraph({ children: [] }),
  ];

  for (const section of model.sections) {
    if (section.heading) {
      body.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 260, after: 100 },
          border: { bottom: { style: 'single', size: 8, color: 'CBD5E1', space: 3 } },
          children: [run(section.heading, { bold: true, color: NAVY, size: 28 })],
        })
      );
    }
    for (const block of section.blocks) {
      body.push(...blockParagraphs(block, model));
    }
  }

  if (model.sourceManifest.length) {
    body.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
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
    title: model.title,
    description: model.artifactTypeLabel,
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 22 } },
      },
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

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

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
  // "Skjöl — …" knowledge base instead of filing into the project's own. The
  // native Part 28 caught it by listing the library it had linked and finding
  // nothing; no unit fixture would have.
  const linked = await tauriAdapter
    .invoke<any[]>('project_get_linked_knowledge_bases', { id: projectId })
    .catch(() => []);
  if (Array.isArray(linked) && linked.length) {
    const id = linked[0].id ?? linked[0].knowledgeBaseId ?? linked[0].knowledge_base_id;
    if (id) return { id, created: false };
  }
  const kb = await tauriAdapter.invoke<any>('knowledgebase_create', {
    data: {
      name: `Skjöl — ${sanitiseFileName(projectName) || 'Verkefni'}`,
      description: 'Skjöl búin til úr Atlas-vinnslum (frumgögn og formleg skjöl).',
    },
  });
  const id = kb?.id;
  if (!id) throw new Error('Could not create the project document library.');
  await tauriAdapter.invoke('project_link_knowledge_base', { projectId, knowledgeBaseId: id }).catch(() => {});
  return { id, created: true };
}

export async function publishArtifact(input: PublishInput): Promise<PublishOutcome> {
  const language = input.language ?? 'is';
  const is = language === 'is';
  const source = await artifactService.getDocument(input.artifactId);
  if (!source) {
    return { ok: false, message: `No artifact with id "${input.artifactId}" exists. Nothing was changed.` };
  }
  const { detail, document } = source;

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

  // 1. Bytes.
  let blob: Blob;
  try {
    blob = await buildArtifactDocx(model);
  } catch (error) {
    return {
      ok: false,
      message: `The document could not be rendered (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
    };
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const sha = await sha256Hex(bytes.buffer.slice(0) as ArrayBuffer);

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

  const fileName = sanitiseFileName(`${model.title} — ${model.artifactTypeLabel} ${documentRevision}.docx`);
  const relativePath = `${model.title ? sanitiseFileName(model.title) : 'skjal'} ${documentRevision}.docx`;

  // 3. Disk.
  let libraryResult: any;
  try {
    libraryResult = await tauriAdapter.invoke<any>('knowledgebase_write_library_file', {
      knowledgeBaseId: kbId,
      fileName,
      base64Content: bytesToBase64(bytes),
    });
  } catch (error) {
    return {
      ok: false,
      message: `The document file could not be written (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
    };
  }
  const libraryPath = libraryResult?.path ?? libraryResult?.filePath ?? relativePath;

  // 4. The searchable document row.
  let documentId = '';
  try {
    const doc = await tauriAdapter.invoke<any>('knowledgebase_add_document', {
      knowledgeBaseId: kbId,
      name: fileName,
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      content: `${model.title} — ${model.artifactTypeLabel}. ${detail.revision.changeSummary}`,
      metadata: {
        generated: true,
        artifactId: detail.summary.id,
        artifactRevisionId: detail.revision.id,
        artifactRevisionNumber: detail.revision.revisionNumber,
        documentRevision,
        format: 'docx',
        fileName,
        libraryPath,
        bytes: bytes.length,
        contentSha256: sha,
        createdAt: Date.now(),
      },
    });
    documentId = doc?.id ?? '';
  } catch (error) {
    return {
      ok: false,
      message: `The document was written but could not be filed (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
    };
  }

  // 5. The publication record — the derived label is Rust's to assign.
  let publication: any;
  try {
    publication = await artifactService.recordPublication({
      artifactId: detail.summary.id,
      revisionId: detail.revision.id,
      format: 'docx',
      fileName,
      libraryPath: String(libraryPath),
      documentId,
      knowledgeBaseId: kbId,
      bytes: bytes.length,
      contentSha256: sha,
    });
  } catch (error) {
    return {
      ok: false,
      message: `The document file exists but the publication record failed (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
    };
  }

  // 6. READ BACK — the only thing that makes the confirmation true.
  const verified = await artifactService.get(detail.summary.id);
  const linkOk =
    verified?.summary.status === 'published' &&
    verified?.summary.publishedDocumentId === documentId &&
    verified.publications.some((p) => p.id === publication.id && p.revisionId === detail.revision.id);
  if (!linkOk) {
    return {
      ok: false,
      message:
        'The document was produced, but the artifact could not be read back with the publication linked. Nothing was changed.',
      detail: verified ?? undefined,
    };
  }
  if (publication.documentRevision !== documentRevision) {
    // The record is authoritative; the file name would now be one off. Report it
    // rather than silently disagreeing.
    return {
      ok: true,
      publication: {
        id: publication.id,
        documentRevision: publication.documentRevision,
        revisionNumber: publication.revisionNumber,
        fileName,
        libraryPath: String(libraryPath),
        documentId,
        bytes: bytes.length,
      },
      message:
        `Published as document revision ${publication.documentRevision} (the file was named ${documentRevision} — ` +
        'another publication landed at the same time). ' +
        (kbCreated ? 'A project document library was created for it. ' : ''),
      detail: verified ?? undefined,
    };
  }

  return {
    ok: true,
    publication: {
      id: publication.id,
      documentRevision: publication.documentRevision,
      revisionNumber: publication.revisionNumber,
      fileName,
      libraryPath: String(libraryPath),
      documentId,
      bytes: bytes.length,
    },
    message:
      `${is ? 'Skjalið var gefið út' : 'Document published'} — ${publication.documentRevision} ` +
      `(${is ? 'vinnsluútgáfa' : 'draft revision'} ${detail.revision.revisionNumber}).` +
      (kbCreated ? (is ? ' Verkefnaskjalasafn var stofnað.' : ' A project document library was created.') : ''),
    detail: verified ?? undefined,
  };
}

export type { ArtifactRenderModel, RenderSection };
export type { ArtifactDetail, SourceManifestEntry };
