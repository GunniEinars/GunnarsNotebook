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
import { resolveVisualSource, visualEvidenceState, visualPresentationDataUrl, type VisualEvidenceState } from './visualEvidence';
import { tauriAdapter } from '../tauriAdapter';
import { formatDate } from '../dateFormat';

export interface RenderSection {
  heading: string;
  level: number;
  blocks: ArtifactBlock[];
  /**
   * True only when the heading holds NOTHING — no content of its own and no
   * deeper subsection before the next heading at its level or above. A chapter
   * whose content lives in its subsections is not empty, and a formal document
   * must not print "nothing recorded" over it.
   */
  empty?: boolean;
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
  /** Every link's resolution — including `missing` / `other-project`. */
  references?: Map<string, ReferenceResolution>;
  /**
   * Every `visual_evidence` block's resolution, keyed by block id — the
   * canonical resolver's verified bytes (bounded presentation) or an honest
   * unavailable/changed state. Filled by `buildRenderModel`; empty for a
   * document with no visual blocks.
   */
  visuals?: Map<string, VisualEvidenceState>;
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
  sections.forEach((section, i) => {
    const next = sections[i + 1];
    section.empty = !!section.heading && section.blocks.length === 0 && !(next && next.heading && next.level > section.level);
  });
  return sections;
}

/**
 * What a link resolves to in the LIVE registers.
 *
 *   `ok`            — the row exists and belongs to the artifact's project;
 *   `missing`       — no such row (never existed, or deleted since);
 *   `other-project` — the row exists but belongs to ANOTHER project. Its label
 *                     is deliberately NOT returned: a formal document for one
 *                     client must never print another project's record, and a
 *                     model that supplies a foreign id is exactly the
 *                     borrowed-id failure `targetResolution` exists to stop.
 */
export interface ReferenceResolution {
  status: 'ok' | 'missing' | 'other-project';
  label: string;
}

/** The key a link is resolved under — one namespace for entities and sources. */
export function referenceKey(kind: 'entity' | 'source', type: string, id: string): string {
  return kind === 'entity' ? `${type}:${id}` : `source-ref:${type}:${id}`;
}

/**
 * How each entity type is read by id. `get` commands take `{ id }` and return
 * the row (or null / an error for a missing one). Registers with no single-row
 * command (`risk`, `submittal`) are read through their project list — the
 * 3.69.0 table named `risk_get` and `submittal_get`, which do not exist, so
 * every risk link in a risk review printed its raw UUID.
 */
type RowReader = (id: string, projectId: string) => Promise<any | null>;

const byGet =
  (command: string, argName = 'id'): RowReader =>
  async (id) =>
    (await tauriAdapter.invoke<any>(command, { [argName]: id })) ?? null;

const byList =
  (command: string): RowReader =>
  async (id, projectId) => {
    const rows = (await tauriAdapter.invoke<any[]>(command, { projectId })) ?? [];
    return rows.find((r: any) => r?.id === id) ?? null;
  };

const ENTITY_READERS: Record<string, RowReader> = {
  task: byGet('task_get'),
  rfi: byGet('rfi_get'),
  risk: byList('risk_list'),
  change_order: byGet('co_get'),
  submittal: byList('submittal_list'),
  transmittal: byGet('transmittal_get'),
  procurement_package: byGet('procurement_package_get'),
  coordination_milestone: byGet('coordination_milestone_get'),
  interface: byGet('coordination_interface_get'),
  deliverable: byGet('deliverable_get'),
  event: byGet('event_get'),
  note: byGet('note_get'),
  contact: byGet('contact_get'),
  communication: byGet('communication_get'),
  cost_estimate: byGet('cost_estimate_get'),
  meeting: byGet('meeting_minutes_get'),
  // `knowledgebase_get_document_content(doc_id)` — the parameter is `docId`.
  source: byGet('knowledgebase_get_document_content', 'docId'),
  project: byGet('project_get'),
};

function clientLabel(row: any): string {
  if (!row) return '';
  const ref = row.rfiNo ?? row.coNumber ?? row.refNo ?? row.packageNo ?? row.meetingNo ?? row.code ?? '';
  const title = row.subject ?? row.title ?? row.name ?? row.summary ?? row.meetingTitle ?? '';
  if (ref && title) return `${ref} — ${title}`;
  return String(ref || title || '').trim();
}

/** Does this row belong to the artifact's project? Unknown ownership is accepted. */
function belongsTo(entityType: string, row: any, projectId: string): boolean {
  if (!projectId || !row) return true;
  if (entityType === 'project') return row.id === projectId;
  if (entityType === 'contact') {
    const projects = Array.isArray(row.projects) ? row.projects : [];
    return projects.length === 0 || projects.includes(projectId);
  }
  // NOTE (3.79.0): `source` no longer passes here — a Notebook document's
  // ownership lives on its KNOWLEDGE BASE, and `resolveSourceDocument` proves
  // that link against the artifact's project. This function stays for the
  // register rows whose own `projectId` is the owner.
  const owner = row.projectId ?? row.project_id;
  return !owner || owner === projectId;
}

/**
 * Resolve a Notebook document against the artifact's project (3.79.0).
 *
 * Before this, `belongsTo('source')` returned `true` unconditionally: a source
 * from ANOTHER project's notebook resolved its name inside any artifact, and a
 * source from an unlinked (global) notebook resolved everywhere. The canonical
 * answer is the document's knowledge base and the projects it is linked to —
 * asked in Rust (`knowledgebase_document_scope`), not re-derived here.
 */
async function resolveSourceDocument(id: string, projectId: string): Promise<ReferenceResolution> {
  let scope: { found?: boolean; name?: string; projectIds?: string[] } | null = null;
  try {
    scope = await tauriAdapter.invoke<any>('knowledgebase_document_scope', { docId: id });
  } catch {
    scope = null;
  }
  if (!scope?.found) return { status: 'missing', label: '' };
  const projects = Array.isArray(scope.projectIds) ? scope.projectIds : [];
  if (projectId && !projects.includes(projectId)) return { status: 'other-project', label: '' };
  return { status: 'ok', label: String(scope.name ?? '').trim() };
}

async function resolveOne(entityType: string, id: string, projectId: string): Promise<ReferenceResolution> {
  if (entityType === 'source') return resolveSourceDocument(id, projectId);
  const reader = ENTITY_READERS[entityType];
  if (!reader) return { status: 'missing', label: '' };
  let row: any = null;
  try {
    row = await reader(id, projectId);
  } catch {
    row = null;
  }
  if (!row) return { status: 'missing', label: '' };
  if (!belongsTo(entityType, row, projectId)) return { status: 'other-project', label: '' };
  const label = entityType === 'project' ? String(row.name ?? '').trim() : clientLabel(row);
  return { status: 'ok', label };
}

/**
 * Resolve every link an artifact carries — entity references AND source
 * references — against the live registers of the artifact's own project.
 *
 * Bounded (one read per distinct link, hard-capped) and failure-tolerant: a
 * link that cannot be resolved stays in the result as `missing` so the renderer
 * can say so, rather than printing a UUID or dropping the reference.
 */
export async function resolveReferences(
  blocks: ArtifactBlock[],
  projectId: string,
  cap = 60
): Promise<Map<string, ReferenceResolution>> {
  const wanted = new Map<string, { type: string; id: string }>();
  for (const block of blocks) {
    if (block.type === 'entity_reference') {
      const key = referenceKey('entity', block.entityType, block.entityId);
      if (!wanted.has(key) && wanted.size < cap) wanted.set(key, { type: block.entityType, id: block.entityId });
    } else if (block.type === 'source_reference') {
      const key = referenceKey('source', block.sourceType, block.sourceId);
      if (!wanted.has(key) && wanted.size < cap) wanted.set(key, { type: block.sourceType, id: block.sourceId });
    } else if (block.type === 'visual_evidence') {
      // Image evidence resolves through the SAME source-scope contract — a
      // foreign-project image is `other-project`, an unlinked notebook's is
      // `missing`, and neither prints its id.
      const key = referenceKey('source', 'source', block.sourceId);
      if (!wanted.has(key) && wanted.size < cap) wanted.set(key, { type: 'source', id: block.sourceId });
    }
  }
  const out = new Map<string, ReferenceResolution>();
  for (const [key, { type, id }] of wanted) {
    out.set(key, await resolveOne(type, id, projectId));
  }
  return out;
}

/**
 * The labels the renderer prints — only for links that resolved inside the
 * project. Kept for callers that only need the display text.
 */
export async function resolveEntityLabels(
  blocks: ArtifactBlock[],
  projectId = '',
  cap = 60
): Promise<Map<string, string>> {
  const resolved = await resolveReferences(blocks, projectId, cap);
  const out = new Map<string, string>();
  for (const [key, value] of resolved) if (value.status === 'ok' && value.label) out.set(key, value.label);
  return out;
}

/**
 * Validate the links a MODEL put into a document before it is stored.
 *
 * The application resolves identity; the model never supplies the authoritative
 * id. A link naming a row that does not exist, or a row of another project, is
 * refused with the offending links named — the same resolve-or-refuse contract
 * as every register write. Returns the refusal sentence, or null when every
 * link is sound.
 */
export async function validateModelReferences(
  blocks: ArtifactBlock[],
  projectId: string
): Promise<string | null> {
  const resolved = await resolveReferences(blocks, projectId, 200);
  const bad: string[] = [];
  for (const [key, value] of resolved) {
    if (value.status === 'ok') continue;
    const shown = key.startsWith('source-ref:') ? key.slice('source-ref:'.length) : key;
    bad.push(`${shown} (${value.status === 'missing' ? 'no such record' : 'belongs to another project'})`);
  }
  if (bad.length === 0) return null;
  return (
    `${bad.length} link(s) name a record that is not in this project: ${bad.slice(0, 10).join('; ')}. ` +
    'Link only ids you read from this project (list_tasks, list_rfis, list_risks …) or leave the link out. ' +
    'Nothing was changed.'
  );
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

/**
 * Resolve every visual block's canonical bytes, bounded.
 *
 * One resolver call per block (hard cap 30) — a document with more image
 * evidence than that is a design review's problem, not a renderer's. A failed
 * resolution is an honest `unavailable`, never an excuse to skip the block.
 */
export async function resolveVisualBlocks(
  blocks: ArtifactBlock[],
  projectId: string,
  cap = 30
): Promise<Map<string, VisualEvidenceState>> {
  const out = new Map<string, VisualEvidenceState>();
  const visualBlocks = blocks.filter((b): b is Extract<ArtifactBlock, { type: 'visual_evidence' }> => b.type === 'visual_evidence');
  for (const block of visualBlocks.slice(0, cap)) {
    const resolution = await resolveVisualSource(block.sourceId, projectId, true);
    out.set(block.id, visualEvidenceState(block, resolution));
  }
  return out;
}

export async function buildRenderModel(input: RenderInput): Promise<ArtifactRenderModel> {
  const language = input.language ?? 'is';
  const references = await resolveReferences(input.blocks, input.summary.projectId);
  const entityLabels = new Map<string, string>();
  for (const [key, value] of references) if (value.status === 'ok' && value.label) entityLabels.set(key, value.label);
  const missing: string[] = [];
  if (!input.project?.name) missing.push('project name');
  const sourceManifest = Array.isArray(input.revision.sourceManifest)
    ? (input.revision.sourceManifest as unknown as SourceManifestEntry[])
    : [];
  const visuals = await resolveVisualBlocks(input.blocks, input.summary.projectId);

  return {
    title: input.summary.title,
    artifactType: input.summary.artifactType,
    artifactTypeLabel: artifactTypeLabel(input.summary.artifactType, language),
    projectId: input.summary.projectId,
    projectName: input.project?.name ?? '',
    projectNr: String(input.project?.projectNr ?? ''),
    revisionNumber: input.revision.revisionNumber,
    documentRevision: input.documentRevision ?? '',
    // Contractual documents carry the app's date format (15.10.2026), never an
    // ISO string and never the machine locale — the `dateFormat.ts` rule.
    date: formatDate(Date.now()),
    language,
    sections: sectionsOf(input.blocks),
    entityLabels,
    references,
    visuals,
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

const ENTITY_WORD_IS: Record<string, string> = {
  task: 'Verkþáttur',
  rfi: 'Fyrirspurn',
  risk: 'Áhætta',
  change_order: 'Breyting',
  submittal: 'Efnissamþykkt',
  transmittal: 'Fylgibréf',
  procurement_package: 'Útboðspakki',
  coordination_milestone: 'Áfangi',
  interface: 'Snertiflötur',
  deliverable: 'Afurð',
  meeting: 'Fundargerð',
  event: 'Viðburður',
  communication: 'Samskipti',
  note: 'Minnispunktur',
  contact: 'Tengiliður',
  cost_estimate: 'Kostnaðaráætlun',
  source: 'Heimild',
  project: 'Verkefni',
};

/**
 * The label a link renders as. The LIVE row's label wins — which is what keeps
 * an artifact from carrying a stale shadow register. A link that does not
 * resolve inside the project renders a professional marker, never the raw id:
 * a UUID in a formal document is noise to the reader and, for a foreign row, a
 * leak. A label stored on the block is a model-supplied string, so it is only
 * ever shown WITH the unresolved marker, never as though it were a real record.
 */
export function linkLabel(
  block: Extract<ArtifactBlock, { type: 'entity_reference' | 'source_reference' }>,
  model: ArtifactRenderModel
): string {
  const isEntity = block.type === 'entity_reference';
  const type = isEntity ? block.entityType : block.sourceType;
  const key = isEntity
    ? referenceKey('entity', block.entityType, block.entityId)
    : referenceKey('source', block.sourceType, block.sourceId);
  const live = model.entityLabels.get(key);
  if (live) return live;
  const is = model.language === 'is';
  const word = is ? (ENTITY_WORD_IS[type] ?? 'Færsla') : type.replace(/_/g, ' ');
  const resolution = model.references?.get(key);
  const marker =
    resolution?.status === 'other-project'
      ? is
        ? 'tilvísun utan verkefnisins'
        : 'reference outside this project'
      : is
        ? 'færsla fannst ekki'
        : 'record not found';
  const stored = String(block.label ?? '').trim();
  return stored ? `${stored} (${marker})` : `${word} (${marker})`;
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
    case 'visual_evidence': {
      const is = model.language === 'is';
      const state = model.visuals?.get(block.id);
      const label = String(block.viewLabel ?? '').trim();
      const caption = String(block.caption ?? '').trim();
      const labelLine = [label, caption !== label ? caption : ''].filter(Boolean).join(' — ');
      const captionHtml = labelLine ? `<figcaption>${escLines(labelLine)}</figcaption>` : '';
      if (!state || state.kind === 'unavailable') {
        // An unavailable image states so — it never vanishes into a gap that
        // reads as "nothing to show" and never shows a different picture.
        return `<figure class="visual-evidence unavailable"><div class="marker">${esc(
          is ? 'Myndin er ekki tiltæk í þessu skjali' : 'The image is not available in this document'
        )}</div>${captionHtml}</figure>`;
      }
      if (state.kind === 'changed') {
        return `<figure class="visual-evidence unavailable"><div class="marker">${esc(
          is
            ? 'Myndinnihald hefur breyst síðan þessi útgáfa var gerð — ekki sýnt hér'
            : 'The source image has changed since this revision — not shown here'
        )}</div>${captionHtml}</figure>`;
      }
      const src = visualPresentationDataUrl(state.resolution);
      if (!src) {
        return `<figure class="visual-evidence unavailable"><div class="marker">${esc(
          is ? 'Myndin er ekki tiltæk í þessu skjali' : 'The image is not available in this document'
        )}</div>${captionHtml}</figure>`;
      }
      return `<figure class="visual-evidence"><img src="${src}" alt="${esc(labelLine || (is ? 'Myndgögn' : 'Visual evidence'))}"/>${captionHtml}</figure>`;
    }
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
        (section.heading
          ? `<h${Math.min(4, Math.max(2, (section.level || 1) + 1))}>${esc(section.heading)}</h${Math.min(
              4,
              Math.max(2, (section.level || 1) + 1)
            )}>`
          : '') +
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
  figure.visual-evidence { margin: 8px 0 14px; break-inside: avoid; }
  figure.visual-evidence img { max-width: 100%; max-height: 90mm; }
  figure.visual-evidence figcaption { font-size: 9pt; color: #475569; margin-top: 3px; }
  figure.visual-evidence.unavailable { border: 1px dashed #cbd5e1; padding: 10px; }
  figure.visual-evidence .marker { color: #64748b; font-style: italic; font-size: 9.5pt; }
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
