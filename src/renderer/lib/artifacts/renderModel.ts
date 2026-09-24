/**
 * Artifact → professional Verkís document.
 *
 * The separation this module exists for: **Atlas produces CONTENT; the
 * application produces PRESENTATION.** A language model that designs its own
 * PDF invents typography, contradicts the brand and cannot paginate. So the
 * document is rendered deterministically from the structured blocks, through a
 * normalised render model, into:
 *
 *   1. a branded DOCX (real bytes, stored in the project library), and
 *   2. a branded HTML view — the same livery `printHtmlReport` prints, which is
 *      how a PDF reaches paper without inventing a second renderer.
 *
 * The Verkís livery is REUSED, not re-invented: the logo PNG is the one the
 * change-order documents use, the navy is the same navy (`2E4F6E`), and the
 * print conventions (`@page { margin: 0mm }` + body margin, `no-break` boxes)
 * are the ones this codebase already documents as mandatory in WebView2.
 *
 * Content rules the renderer enforces, because they are correctness not style:
 *   • entity links resolve to the LIVE row's label — never a stored copy;
 *   • a missing value renders as `Óstaðfest` / `Vantar ákvörðun`, never omitted
 *     (an absent cell reads as "nothing to say", which is a different claim);
 *   • everything is HTML-escaped; no model-authored markup can execute.
 */

import type { ArtifactPublication, ArtifactRevision, ArtifactSummary } from '../bindings';
import { type ArtifactBlock, blocksToPlainText } from './blocks';
import type { SourceManifestEntry } from './service';
import { tauriAdapter } from '../tauriAdapter';

export interface RenderSection {
  heading: string;
  level: number;
  blocks: ArtifactBlock[];
}

export interface RenderEntityLabel {
  entityType: string;
  entityId: string;
  /** The live label; '' when the row could not be resolved. */
  label: string;
}

export interface ArtifactRenderModel {
  title: string;
  artifactType: string;
  artifactTypeLabel: string;
  projectId: string;
  projectName: string;
  projectNr: string;
  revisionNumber: number;
  /** "01", "02" — the formal document revision, assigned at publication time. */
  documentRevision: string;
  /** ISO day of the render. */
  date: string;
  language: 'is' | 'en';
  sections: RenderSection[];
  /** Entity labels resolved from the live registers, keyed by `${type}:${id}`. */
  entityLabels: Map<string, string>;
  sourceManifest: SourceManifestEntry[];
  /** Metadata the document would normally carry but the project lacks. */
  missing: string[];
}

const TYPE_LABELS_IS: Record<string, string> = {
  execution_plan: 'Framkvæmdaáætlun',
  meeting_agenda: 'Fundarboð / dagskrá',
  meeting_minutes: 'Fundargerð',
  project_brief: 'Verkefnalýsing',
  risk_review: 'Áhættugreining',
  decision_summary: 'Samantekt ákvarðana',
  checklist: 'Gátlisti',
  weekly_report: 'Vikuskýrsla',
  rfi_review: 'Yfirferð fyrirspurna',
  freeform_professional: 'Skjal',
};

const TYPE_LABELS_EN: Record<string, string> = {
  execution_plan: 'Execution plan',
  meeting_agenda: 'Meeting agenda',
  meeting_minutes: 'Meeting minutes',
  project_brief: 'Project brief',
  risk_review: 'Risk review',
  decision_summary: 'Decision summary',
  checklist: 'Checklist',
  weekly_report: 'Weekly report',
  rfi_review: 'RFI review',
  freeform_professional: 'Document',
};

export function artifactTypeLabel(type: string, language: 'is' | 'en' = 'is'): string {
  return (language === 'is' ? TYPE_LABELS_IS : TYPE_LABELS_EN)[type] ?? TYPE_LABELS_EN.freeform_professional;
}

/** Split blocks into sections by heading; content before the first heading is
 * its own untitled section so nothing is ever dropped by the renderer. */
export function sectionsOf(blocks: ArtifactBlock[]): RenderSection[] {
  const sections: RenderSection[] = [];
  let current: RenderSection = { heading: '', level: 0, blocks: [] };
  for (const block of blocks) {
    if (block.type === 'heading') {
      if (current.blocks.length > 0 || current.heading) sections.push(current);
      current = { heading: block.text, level: block.level, blocks: [] };
    } else {
      current.blocks.push(block);
    }
  }
  if (current.blocks.length > 0 || current.heading) sections.push(current);
  return sections;
}

/**
 * Resolve the labels of every entity an artifact links to.
 *
 * Bounded (one read per distinct link, hard-capped) and failure-tolerant: an
 * unresolvable row renders as `entityType id` rather than pretending the link
 * is not there — a missing label is information (the row may have been
 * deleted), and silently dropping the reference would be the artifact hiding
 * its own provenance.
 */
export async function resolveEntityLabels(
  blocks: ArtifactBlock[],
  cap = 60
): Promise<Map<string, string>> {
  const wanted = new Map<string, string>();
  for (const block of blocks) {
    if (block.type === 'entity_reference') {
      const key = `${block.entityType}:${block.entityId}`;
      if (!wanted.has(key) && wanted.size < cap) wanted.set(key, block.entityType);
    }
  }

  const out = new Map<string, string>();
  for (const [key, entityType] of wanted) {
    const id = key.slice(entityType.length + 1);
    const label = await labelForEntity(entityType, id);
    if (label) out.set(key, label);
  }
  return out;
}

const GETTERS: Record<string, string> = {
  task: 'task_get',
  rfi: 'rfi_get',
  risk: 'risk_get',
  change_order: 'co_get',
  submittal: 'submittal_get',
  transmittal: 'transmittal_get',
  procurement_package: 'procurement_package_get',
  coordination_milestone: 'coordination_milestone_get',
  deliverable: 'deliverable_get',
  event: 'event_get',
  note: 'note_get',
  contact: 'contact_get',
  communication: 'communication_get',
  cost_estimate: 'cost_estimate_get',
  meeting: 'meeting_minutes_get',
  source: 'knowledgebase_get_document_content',
};

function clientLabel(row: any): string {
  if (!row) return '';
  const ref = row.rfiNo ?? row.coNumber ?? row.refNo ?? row.packageNo ?? row.meetingNo ?? row.projectNr ?? '';
  const title = row.subject ?? row.title ?? row.name ?? row.summary ?? row.meetingTitle ?? '';
  if (ref && title) return `${ref} — ${title}`;
  return String(ref || title || '').trim();
}

async function labelForEntity(entityType: string, id: string): Promise<string> {
  const getter = GETTERS[entityType];
  if (!getter) return '';
  try {
    const row = await tauriAdapter.invoke<any>(getter, { id });
    if (entityType === 'source' && row) return String(row.name ?? '').trim();
    return clientLabel(row);
  } catch {
    return '';
  }
}

export interface RenderInput {
  summary: ArtifactSummary;
  revision: ArtifactRevision;
  project: { id: string; name: string; projectNr?: string } | null;
  blocks: ArtifactBlock[];
  language?: 'is' | 'en';
  /** Assigned by the publication record; "" renders as a draft marker. */
  documentRevision?: string;
}

export async function buildRenderModel(input: RenderInput): Promise<ArtifactRenderModel> {
  const language = input.language ?? 'is';
  const entityLabels = await resolveEntityLabels(input.blocks);
  const missing: string[] = [];
  if (!input.project?.name) missing.push('project name');
  const sourceManifest = Array.isArray(input.revision.sourceManifest)
    ? (input.revision.sourceManifest as unknown as SourceManifestEntry[])
    : [];

  return {
    title: input.summary.title,
    artifactType: input.summary.artifactType,
    artifactTypeLabel: artifactTypeLabel(input.summary.artifactType, language),
    projectId: input.summary.projectId,
    projectName: input.project?.name ?? '',
    projectNr: String(input.project?.projectNr ?? ''),
    revisionNumber: input.revision.revisionNumber,
    documentRevision: input.documentRevision ?? '',
    date: new Date().toISOString().slice(0, 10),
    language,
    sections: sectionsOf(input.blocks),
    entityLabels,
    sourceManifest,
    missing,
  };
}

// ── HTML (the print path) ────────────────────────────────────────────────────

const NAVY = '#2e4f6e';
const RED = '#c8102e';

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escLines(text: string): string {
  return esc(text).replace(/\n/g, '<br/>');
}

const UNKNOWN_MARKER_IS = 'Óstaðfest';
const DECISION_MARKER_IS = 'Vantar ákvörðun';

/** The label a link renders as. `label` stored on the block wins only as a
 * last resort — the LIVE row's label is preferred, which is what keeps an
 * artifact from carrying a stale shadow register. */
function linkLabel(
  block: Extract<ArtifactBlock, { type: 'entity_reference' | 'source_reference' }>,
  model: ArtifactRenderModel
): string {
  const isEntity = block.type === 'entity_reference';
  const key = isEntity ? `${block.entityType}:${block.entityId}` : '';
  const live = isEntity ? model.entityLabels.get(key) : '';
  const fallback = block.label ?? '';
  if (live) return live;
  if (fallback) return fallback;
  return isEntity ? `${block.entityType} ${block.entityId}` : block.sourceId;
}

function renderBlockHtml(block: ArtifactBlock, model: ArtifactRenderModel): string {
  switch (block.type) {
    case 'heading':
      return `<h${Math.min(3, Math.max(2, block.level + 1))} class="h lvl${block.level}">${esc(block.text)}</h${Math.min(
        3,
        Math.max(2, block.level + 1)
      )}>`;
    case 'paragraph':
      return `<p>${escLines(block.text)}</p>`;
    case 'bullet_list':
      return `<ul>${block.items.map((i) => `<li>${escLines(i.text)}</li>`).join('')}</ul>`;
    case 'numbered_list':
      return `<ol>${block.items.map((i) => `<li>${escLines(i.text)}</li>`).join('')}</ol>`;
    case 'checklist':
      return `<ul class="checklist">${block.items
        .map((item) => {
          const meta = [item.owner ? esc(item.owner) : '', item.dueDate ? esc(item.dueDate) : '']
            .filter(Boolean)
            .join(' · ');
          return `<li>${item.checked ? '☒' : '☐'} ${escLines(item.text)}${meta ? ` <span class="meta">(${meta})</span>` : ''}</li>`;
        })
        .join('')}</ul>`;
    case 'table':
      return (
        `<table><thead><tr>${block.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>` +
        `<tbody>${block.rows
          .map(
            (row) =>
              `<tr>${row.cells
                .map(
                  (c) =>
                    // A blank cell reads as a fact ("nothing to say"); the
                    // marker states that the value is not there.
                    `<td>${String(c ?? '').trim() ? escLines(c) : esc(model.language === 'is' ? UNKNOWN_MARKER_IS : 'Not stated')}</td>`
                )
                .join('')}</tr>`
          )
          .join('')}</tbody></table>`
      );
    case 'callout':
      return `<div class="callout ${esc(block.tone)}">${escLines(block.text)}</div>`;
    case 'divider':
      return '<hr/>';
    case 'entity_reference':
      return `<p class="ref">→ ${esc(linkLabel(block, model))}${block.note ? ` — ${esc(block.note)}` : ''}</p>`;
    case 'source_reference':
      return `<p class="ref">↳ ${esc(linkLabel(block, model))}${block.note ? ` — ${esc(block.note)}` : ''}</p>`;
    default:
      return '';
  }
}

/**
 * The branded HTML document. Printed through `printHtmlReport` — the iframe
 * path, which is the ONLY one that works in WebView2.
 */
export function renderVerkisHtml(model: ArtifactRenderModel, logoDataUrl?: string): string {
  const is = model.language === 'is';
  const body = model.sections
    .map(
      (section) =>
        `<section class="section">` +
        (section.heading ? `<h2>${esc(section.heading)}</h2>` : '') +
        section.blocks.map((b) => renderBlockHtml(b, model)).join('') +
        `</section>`
    )
    .join('');

  const meta: Array<[string, string]> = [
    [is ? 'Verkefni' : 'Project', `${model.projectName}${model.projectNr ? ` (${model.projectNr})` : ''}`],
    [is ? 'Skjalagerð' : 'Document type', model.artifactTypeLabel],
    [
      is ? 'Útgáfa' : 'Revision',
      model.documentRevision
        ? `${model.documentRevision} (${is ? 'byggt á' : 'from'} ${is ? 'vinnsluútgáfu' : 'draft revision'} ${model.revisionNumber})`
        : `${is ? 'Vinnsluútgáfa' : 'Draft revision'} ${model.revisionNumber}`,
    ],
    [is ? 'Dagsetning' : 'Date', model.date],
  ];

  const sourceNote = model.sourceManifest.length
    ? `<section class="section sources"><h2>${is ? 'Heimildir' : 'Sources'}</h2><p class="meta">${is ? 'Byggt á' : 'Based on'} ${model.sourceManifest.length} ${is ? 'færslum í verkefninu' : 'project records'}.</p></section>`
    : '';

  return `<!DOCTYPE html>
<html lang="${model.language}">
<head>
<meta charset="utf-8"/>
<title>${esc(model.title)}</title>
<style>
  /* Zero @page margin + body margin: WebView2 prints its own header/URL strip
     into any non-zero @page margin (the export rule in AGENTS.md). */
  @page { size: A4; margin: 0mm; }
  * { box-sizing: border-box; }
  body { margin: 16mm 16mm 14mm; font-family: 'Segoe UI', Calibri, Arial, sans-serif; color: #1e293b; font-size: 10pt; line-height: 1.5; }
  .band { display: flex; align-items: center; justify-content: space-between; border-bottom: 2.5px solid ${NAVY}; padding-bottom: 6px; margin-bottom: 14px; }
  .band .logo { height: 34px; }
  .band .brand { font-size: 9pt; color: ${NAVY}; letter-spacing: .06em; text-align: right; }
  h1 { font-size: 19pt; color: ${NAVY}; margin: 4px 0 2px; }
  .subtitle { font-size: 11pt; color: #64748b; margin-bottom: 16px; }
  table.meta { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
  table.meta td { border: 1px solid #cbd5e1; padding: 5px 8px; vertical-align: top; }
  table.meta td.k { background: #f1f5f9; font-weight: 600; width: 32%; }
  .section { break-inside: avoid-page; margin-bottom: 14px; }
  h2 { font-size: 13pt; color: ${NAVY}; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; margin: 16px 0 8px; }
  h3 { font-size: 11.5pt; color: ${NAVY}; margin: 12px 0 4px; }
  h4 { font-size: 10.5pt; margin: 10px 0 4px; }
  p { margin: 0 0 8px; }
  ul, ol { margin: 0 0 10px 18px; padding: 0; }
  li { margin-bottom: 3px; }
  ul.checklist { list-style: none; margin-left: 0; }
  ul.checklist li { margin-bottom: 5px; }
  .meta { color: #64748b; font-size: 9pt; }
  table { width: 100%; border-collapse: collapse; margin: 6px 0 12px; break-inside: auto; }
  th { background: ${NAVY}; color: #fff; text-align: left; padding: 5px 7px; font-size: 9.5pt; }
  td { border: 1px solid #cbd5e1; padding: 5px 7px; vertical-align: top; break-inside: avoid; }
  tr { break-inside: avoid; }
  .callout { border-left: 4px solid ${NAVY}; background: #f8fafc; padding: 7px 10px; margin: 6px 0 10px; }
  .callout.warning { border-left-color: #d97706; background: #fffbeb; }
  .callout.attention { border-left-color: ${RED}; background: #fef2f2; }
  .ref { color: ${NAVY}; font-size: 9.5pt; margin: 2px 0 8px; }
  hr { border: none; border-top: 1px solid #e2e8f0; margin: 12px 0; }
  .muted { color: #94a3b8; }
  @media print { .section { page-break-inside: avoid; } h2 { page-break-after: avoid; } }
</style>
</head>
<body>
  <div class="band">
    ${logoDataUrl ? `<img class="logo" src="${logoDataUrl}" alt="Verkís"/>` : `<div class="brand" style="font-size:14pt;font-weight:700;">VERKÍS</div>`}
    <div class="brand">${esc(model.projectName)}${model.projectNr ? ` · ${esc(model.projectNr)}` : ''}${model.documentRevision ? ` · ${esc(model.documentRevision)}` : ''}</div>
  </div>
  <h1>${esc(model.title)}</h1>
  <div class="subtitle">${esc(model.artifactTypeLabel)}</div>
  <table class="meta">
    ${meta.map(([k, v]) => `<tr><td class="k">${esc(k)}</td><td>${esc(v || (is ? UNKNOWN_MARKER_IS : 'Not stated'))}</td></tr>`).join('')}
  </table>
  ${body || `<p class="muted">${is ? 'Skjalið er tómt.' : 'The document is empty.'}</p>`}
  ${sourceNote}
  <div class="footer meta" style="margin-top:22px;padding-top:8px;border-top:1px solid #e2e8f0;">
    ${esc(model.title)}${model.documentRevision ? ` · ${esc(model.documentRevision)}` : ''} · ${esc(model.date)}
  </div>
</body>
</html>`;
}

/** Markdown for the generic byte renderers (PDF/DOCX via `renderDocumentBytes`)
 * and for a quick text copy. Entity links become their live labels. */
export function renderVerkisMarkdown(model: ArtifactRenderModel): string {
  const parts: string[] = [`# ${model.title}`, `_${model.artifactTypeLabel}_`, ''];
  parts.push(`- **${model.language === 'is' ? 'Verkefni' : 'Project'}:** ${model.projectName}${model.projectNr ? ` (${model.projectNr})` : ''}`);
  parts.push(
    `- **${model.language === 'is' ? 'Útgáfa' : 'Revision'}:** ${
      model.documentRevision || `${model.language === 'is' ? 'Vinnsluútgáfa' : 'Draft'} ${model.revisionNumber}`
    }`
  );
  parts.push(`- **${model.language === 'is' ? 'Dagsetning' : 'Date'}:** ${model.date}`, '');
  for (const section of model.sections) {
    if (section.heading) parts.push(`${'#'.repeat(Math.min(3, Math.max(2, section.level + 1)))} ${section.heading}`);
    parts.push(
      blocksToPlainText(
        section.blocks.map((b) =>
          b.type === 'entity_reference' || b.type === 'source_reference'
            ? { ...b, label: linkLabel(b, model) }
            : b
        )
      )
    );
    parts.push('');
  }
  return parts.join('\n');
}

/** The publication row for an artifact, or null when it has never been published. */
export function latestPublication(publications: ArtifactPublication[]): ArtifactPublication | null {
  return publications.length
    ? publications.slice().sort((a, b) => b.createdAt - a.createdAt)[0]
    : null;
}

export { UNKNOWN_MARKER_IS, DECISION_MARKER_IS };
