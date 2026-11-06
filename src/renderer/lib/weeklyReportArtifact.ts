/**
 * The small CONNECT between the reviewed weekly status report and the EXISTING
 * work-product (artifact) domain.
 *
 * There is no second report engine here:
 *
 *   • the CONTENT is the report object the user just reviewed (the five parsed
 *     sections plus the app-read Recorded Decisions section);
 *   • the PROVENANCE is the canonical rows that snapshot actually put in front
 *     of the model (`WeeklyStatusReport.sources`), never a fresh read;
 *   • the WRITE is `artifactService.create` / `revise` — the same functions the
 *     artifact workspace and the Atlas tools use;
 *   • publishing is a separate, explicit action and is never performed here.
 *
 * A first save creates a draft artifact. A later save for the same project and
 * reporting period appends a revision to the SAME artifact (identified by its
 * stored template key), so a retry is idempotent and history is traceable. The
 * previous revision is immutable: a historical report never changes because the
 * project moved on.
 */

import { artifactService } from './artifacts/service';
import type { ArtifactSummary, SourceManifestEntry } from './artifacts/service';
import { type ArtifactBlock, validateBlocks } from './artifacts/blocks';
import { resolveProjectWriteAuthority } from './projectAuthority';
import { formatDateLong, formatDateTime } from './dateFormat';
import {
  WEEKLY_SECTION_LABELS,
  weeklyReportIncompleteText,
  weeklyReportRecordedText,
  weeklyReportSectionEntries,
} from './weeklyReportPresentation';
import type { WeeklyStatusReport } from './weeklyStatusService';

export const WEEKLY_REPORT_ARTIFACT_TYPE = 'weekly_report';
export const WEEKLY_REPORT_TEMPLATE_PREFIX = 'weekly_status_v1';

/** Stable identity of the weekly-report series for one project and period. */
export function weeklyReportTemplateKey(
  report: Pick<WeeklyStatusReport, 'projectId' | 'periodStart' | 'periodEnd'>
): string {
  return `${WEEKLY_REPORT_TEMPLATE_PREFIX}:${report.projectId}:${report.periodStart}:${report.periodEnd}`;
}

export function weeklyReportArtifactTitle(
  report: Pick<WeeklyStatusReport, 'language' | 'projectName' | 'periodEnd'>
): string {
  const prefix = report.language === 'is' ? 'Vikuskýrsla' : 'Weekly status report';
  return `${prefix} — ${report.projectName} — ${report.periodEnd}`;
}

export interface WeeklyReportArtifactPayload {
  title: string;
  artifactType: typeof WEEKLY_REPORT_ARTIFACT_TYPE;
  templateKey: string;
  blocks: ArtifactBlock[];
  sourceManifest: SourceManifestEntry[];
}

/** Split a model section into the same bullet/paragraph shape the dialog shows. */
function pushContentBlocks(
  blocks: ArtifactBlock[],
  content: string,
  nextId: (prefix: string) => string
): void {
  const lines = content
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  let bullets: string[] = [];
  const flush = () => {
    if (bullets.length === 0) return;
    blocks.push({
      id: nextId('list'),
      type: 'bullet_list',
      items: bullets.map((text) => ({ id: nextId('item'), text })),
    });
    bullets = [];
  };
  for (const line of lines) {
    const bullet = line.match(/^[-•*]\s+(.*)$/u);
    if (bullet) {
      bullets.push(bullet[1]);
    } else {
      flush();
      blocks.push({ id: nextId('p'), type: 'paragraph', text: line });
    }
  }
  flush();
}

/**
 * The artifact content. It is deterministic for a given report snapshot, so a
 * retry of the same save compares equal and writes nothing.
 */
export function buildWeeklyReportArtifact(report: WeeklyStatusReport): WeeklyReportArtifactPayload {
  const labels = WEEKLY_SECTION_LABELS[report.language];
  let sequence = 0;
  const nextId = (prefix: string) => `wr_${String((sequence += 1)).padStart(3, '0')}_${prefix}`;
  const blocks: ArtifactBlock[] = [
    { id: nextId('h'), type: 'heading', level: 1, text: labels.reportTitle },
    {
      id: nextId('p'),
      type: 'paragraph',
      text: `${labels.period}: ${formatDateLong(
        report.periodStart,
        report.language
      )} – ${formatDateLong(report.periodEnd, report.language)}\n${labels.generated}: ${formatDateTime(
        report.generatedAt
      )}`,
    },
  ];

  const incomplete = weeklyReportIncompleteText(report, report.language);
  if (incomplete) {
    blocks.push({ id: nextId('callout'), type: 'callout', tone: 'warning', text: incomplete });
  }

  for (const entry of weeklyReportSectionEntries(report, report.language)) {
    blocks.push({ id: nextId('h'), type: 'heading', level: 2, text: entry.title });
    pushContentBlocks(blocks, entry.content, nextId);
  }

  blocks.push({ id: nextId('h'), type: 'heading', level: 2, text: labels.recorded });
  if (report.decisionsState === 'failed') {
    blocks.push({
      id: nextId('callout'),
      type: 'callout',
      tone: 'warning',
      text: weeklyReportRecordedText(report, report.language),
    });
  } else if (report.recordedDecisions.length === 0) {
    blocks.push({
      id: nextId('p'),
      type: 'paragraph',
      text: weeklyReportRecordedText(report, report.language),
    });
  } else {
    blocks.push({
      id: nextId('list'),
      type: 'bullet_list',
      items: report.recordedDecisions.map((decision) => ({
        id: nextId('item'),
        text: `${decision.title}${decision.excerpt ? ` — ${decision.excerpt}` : ''}`,
      })),
    });
  }
  blocks.push({ id: nextId('p'), type: 'paragraph', text: labels.recordedNote });

  return {
    title: weeklyReportArtifactTitle(report),
    artifactType: WEEKLY_REPORT_ARTIFACT_TYPE,
    templateKey: weeklyReportTemplateKey(report),
    blocks,
    sourceManifest: buildWeeklyReportSourceManifest(report),
  };
}

/**
 * The manifest lists exactly the rows the snapshot used. A note is reported
 * project evidence, never an approval; every other family is application state.
 */
export function buildWeeklyReportSourceManifest(report: WeeklyStatusReport): SourceManifestEntry[] {
  const entries: SourceManifestEntry[] = [];
  const seen = new Set<string>();
  const add = (entry: SourceManifestEntry) => {
    if (!entry.sourceId) return;
    const key = `${entry.sourceType}:${entry.sourceId}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ ...entry, at: report.generatedAt });
  };

  for (const source of report.sources) {
    const note = source.sourceType === 'note';
    add({
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      label: source.label,
      sourceClass: note ? 'project_evidence' : 'application_state',
      evidenceBasis: note ? 'reported_information' : 'canonical_application_state',
    });
  }
  return entries;
}

/** Content-only identity of a block list — ids and ordering of keys do not count. */
export function weeklyReportBlockSignature(blocks: ArtifactBlock[]): string {
  const keyOf = (block: ArtifactBlock): unknown => {
    switch (block.type) {
      case 'heading':
        return ['heading', block.level, block.text];
      case 'paragraph':
        return ['paragraph', block.text];
      case 'bullet_list':
      case 'numbered_list':
        return [block.type, block.items.map((item) => item.text)];
      case 'checklist':
        return [
          'checklist',
          block.items.map((item) => [item.text, item.checked, item.owner ?? '', item.dueDate ?? '']),
        ];
      case 'table':
        return ['table', block.columns, block.rows.map((row) => row.cells)];
      case 'callout':
        return ['callout', block.tone, block.text];
      case 'divider':
        return ['divider'];
      case 'entity_reference':
        return ['entity_reference', block.entityType, block.entityId, block.label ?? '', block.note ?? ''];
      case 'source_reference':
        return ['source_reference', block.sourceType, block.sourceId, block.label ?? '', block.note ?? ''];
      case 'visual_evidence':
        return [
          'visual_evidence',
          block.sourceType,
          block.sourceId,
          block.caption ?? '',
          block.viewLabel ?? '',
          block.contentSha256 ?? '',
        ];
    }
  };
  return JSON.stringify(blocks.map(keyOf));
}

export function weeklyReportManifestSignature(entries: SourceManifestEntry[]): string {
  const rows = entries
    .map((entry) => [
      entry.sourceType,
      entry.sourceId,
      entry.label ?? '',
      entry.sourceClass ?? '',
      entry.evidenceBasis ?? '',
      entry.currentness ?? '',
      entry.modality ?? '',
    ])
    .sort((a, b) => `${a[0]}:${a[1]}`.localeCompare(`${b[0]}:${b[1]}`));
  return JSON.stringify(rows);
}

export type SaveWeeklyReportOutcome =
  | {
      ok: true;
      status: 'created' | 'revision' | 'unchanged';
      artifactId: string;
      title: string;
      revisionId: string;
      revisionNumber: number;
    }
  | { ok: false; reason: string; outcomeCode?: string };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function revisionManifest(revision: { sourceManifest: unknown }): SourceManifestEntry[] {
  return Array.isArray(revision.sourceManifest)
    ? (revision.sourceManifest as SourceManifestEntry[])
    : [];
}

async function verifyStored(
  projectId: string,
  artifactId: string,
  revisionId: string,
  payload: WeeklyReportArtifactPayload
): Promise<boolean> {
  const readBack = await artifactService.getDocument(artifactId);
  if (!readBack) return false;
  const manifest = revisionManifest(readBack.detail.revision);
  return (
    readBack.detail.summary.projectId === projectId &&
    readBack.detail.summary.artifactType === payload.artifactType &&
    readBack.detail.summary.templateKey === payload.templateKey &&
    readBack.detail.summary.title === payload.title &&
    readBack.detail.revision.id === revisionId &&
    weeklyReportBlockSignature(readBack.document.blocks) ===
      weeklyReportBlockSignature(payload.blocks) &&
    weeklyReportManifestSignature(manifest) === weeklyReportManifestSignature(payload.sourceManifest)
  );
}

/**
 * Save the EXACT report the user reviewed as a draft work product.
 *
 * Not a publication. Not a new model generation. The previous revision is never
 * rewritten; a changed report appends a new revision with a compare-and-swap
 * base, and an identical retry is reported as unchanged.
 */
export async function saveWeeklyReportArtifact(input: {
  projectId: string;
  report: WeeklyStatusReport;
}): Promise<SaveWeeklyReportOutcome> {
  const { projectId, report } = input;
  if (!projectId || report.projectId !== projectId) {
    return {
      ok: false,
      reason: 'The report was generated for a different project. Nothing was changed.',
    };
  }

  // Same authority as every project-scoped write: a frozen, closed, finished or
  // unrecognised project is refused, and an unreadable project fails closed.
  const authority = await resolveProjectWriteAuthority(projectId);
  if (!authority.writable) {
    return { ok: false, reason: authority.refusal, outcomeCode: authority.outcomeCode };
  }

  const payload = buildWeeklyReportArtifact(report);
  const invalid = validateBlocks(payload.blocks);
  if (invalid.length > 0) {
    return {
      ok: false,
      reason: `The report could not be written (${invalid[0].message}). Nothing was changed.`,
    };
  }

  let artifacts: ArtifactSummary[];
  try {
    artifacts = await artifactService.list(projectId);
  } catch (error) {
    return {
      ok: false,
      reason: `The work products could not be read (${errorText(error)}). Nothing was changed.`,
    };
  }

  const isSeries = (artifact: ArtifactSummary) =>
    artifact.artifactType === WEEKLY_REPORT_ARTIFACT_TYPE &&
    artifact.templateKey === payload.templateKey;

  const matching = artifacts.filter(isSeries);
  if (matching.length > 1) {
    return {
      ok: false,
      reason: `More than one saved weekly report exists for this period (${matching.length}). Nothing was changed; open Work Products and remove the duplicate.`,
    };
  }

  let existing: ArtifactSummary | undefined = matching[0];
  if (!existing) {
    try {
      const created = await artifactService.create({
        projectId,
        title: payload.title,
        artifactType: payload.artifactType,
        templateKey: payload.templateKey,
        blocks: payload.blocks,
        sourceManifest: payload.sourceManifest,
        createdBy: 'user',
      });
      const verified = await verifyStored(
        projectId,
        created.summary.id,
        created.revision.id,
        payload
      );
      if (!verified) {
        return {
          ok: false,
          reason: `The report was stored but did not read back as written (artifact ${created.summary.id}). Open it in Work Products to check it; nothing was published.`,
          outcomeCode: 'ARTIFACT_READBACK_FAILED',
        };
      }
      return {
        ok: true,
        status: 'created',
        artifactId: created.summary.id,
        title: created.summary.title,
        revisionId: created.revision.id,
        revisionNumber: created.summary.currentRevisionNumber,
      };
    } catch (error) {
      // Between our list and our create, another process (or another window)
      // may have created the series. The database refuses the duplicate; read
      // the series back and continue through the SAME compare/revise path, so
      // an identical racer is "unchanged" and a different one appends exactly
      // one revision. If no series appeared, the original failure is reported.
      const after = await artifactService.list(projectId).catch(() => null);
      const raced = after?.filter(isSeries) ?? [];
      if (raced.length !== 1) {
        return {
          ok: false,
          reason: `The report could not be saved (${errorText(error)}). Nothing was changed.`,
        };
      }
      existing = raced[0];
    }
  }

  if (!existing) {
    return {
      ok: false,
      reason: 'The saved weekly report could not be resolved. Nothing was changed.',
    };
  }

  if (existing.status === 'archived') {
    return {
      ok: false,
      reason:
        'The saved weekly report for this period is archived. Restore it in Work Products before saving a new revision. Nothing was changed.',
    };
  }

  const current = await artifactService.getDocument(existing.id).catch(() => null);
  if (!current) {
    return {
      ok: false,
      reason: 'The saved weekly report could not be read. Nothing was changed.',
    };
  }

  const currentManifest = revisionManifest(current.detail.revision);
  if (
    weeklyReportBlockSignature(current.document.blocks) ===
      weeklyReportBlockSignature(payload.blocks) &&
    weeklyReportManifestSignature(currentManifest) ===
      weeklyReportManifestSignature(payload.sourceManifest)
  ) {
    return {
      ok: true,
      status: 'unchanged',
      artifactId: existing.id,
      title: existing.title,
      revisionId: current.detail.revision.id,
      revisionNumber: current.detail.revision.revisionNumber,
    };
  }

  try {
    const revised = await artifactService.revise({
      id: existing.id,
      title: payload.title,
      blocks: payload.blocks,
      sourceManifest: payload.sourceManifest,
      baseRevisionId: current.detail.revision.id,
      changeSummary: `${weeklyReportArtifactTitle(report)} — generated ${formatDateTime(
        report.generatedAt
      )}`,
      createdBy: 'user',
    });
    const verified = await verifyStored(projectId, existing.id, revised.revision.id, payload);
    if (!verified) {
      return {
        ok: false,
        reason: `The revision was stored but did not read back as written (artifact ${existing.id}). Open it in Work Products to check it; nothing was published.`,
        outcomeCode: 'ARTIFACT_READBACK_FAILED',
      };
    }
    return {
      ok: true,
      status: 'revision',
      artifactId: existing.id,
      title: revised.summary.title,
      revisionId: revised.revision.id,
      revisionNumber: revised.summary.currentRevisionNumber,
    };
  } catch (error) {
    return {
      ok: false,
      reason: `The new revision could not be saved (${errorText(error)}). Nothing was changed.`,
    };
  }
}
