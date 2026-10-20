/**
 * THE FORMAL WORK PRODUCT QUALITY GATE, WIRED TO THE ARTIFACT.
 *
 * `quality.ts` is the pure validator. This module is the APP-OWNED BRIDGE that
 * lets the real artifact publish path use it: it projects a stored artifact
 * revision — its blocks and its source manifest — into the validator's input,
 * and (when a caller holds the model's own structured declarations) accepts
 * those verbatim.
 *
 * WHAT IS APP-OWNED HERE
 *
 * The projection reads only durable, app-owned facts:
 *
 *   • **Sources** come from the revision's `sourceManifest`. Each entry's
 *     certainty is assigned by the APPLICATION from its `sourceType` (a
 *     register row is canonical state — `confirmed`; a message or document is
 *     something that says this — `observed`; anything else fails closed to
 *     `unknown`). The revision's own `evidenceBasis`/`sourceClass` are carried
 *     through, never retyped.
 *   • **Findings** are the document's ASSERTIONS: a paragraph or callout that is
 *     followed by citation blocks (`source_reference` / `entity_reference`) is
 *     an evidence-bearing finding whose sources are exactly those it declares.
 *     A paragraph with no citation is ordinary prose, not a formal claim, and is
 *     deliberately non-evidence-bearing — a casual note must not be blocked.
 *   • A projected finding's certainty is the WEAKEST of its cited sources, so a
 *     document can never assert more certainty than its own evidence: the gate's
 *     job here is traceability and honesty of the manifest, not mind-reading.
 *   • **List structure** is read from adjacent list blocks, with a spacer
 *     between runs so two lists a paragraph apart are never treated as
 *     fragmented.
 *
 * The epistemic-upgrade family (`EPISTEMIC_UPGRADE`, `OPEN_DECISION_UPGRADED`,
 * `UNSUPPORTED_ASSERTION`, `MISSING_QUALITY_METADATA`) needs a candidate that
 * DECLARES per-finding metadata. When the caller holds that declaration — the
 * formal-work-product path — it is passed as `declaration` and enforced whole;
 * the projection then only supplies the manifest and lineage it does not carry.
 */

import {
  buildQualityManifest,
  evaluateWorkProductQuality,
  weakestEpistemic,
  type QualityFinding,
  type QualityInput,
  type QualityIssue,
  type QualityList,
  type QualityManifestRef,
  type QualityReport,
  type QualitySource,
} from './quality';
import type { EvidenceBasis, EvidenceEpistemic, EvidenceSourceType } from '../evidence/types';
import type { ArtifactBlock } from './blocks';
import type { SourceManifestEntry } from './service';

/** The structured declaration a caller may hold for a formal work product. */
export interface ArtifactQualityDeclaration {
  findings: QualityFinding[];
  sources: QualitySource[];
  lists?: QualityList[];
}

function manifestOf(revision: { sourceManifest?: unknown }): SourceManifestEntry[] {
  return Array.isArray(revision.sourceManifest)
    ? (revision.sourceManifest as unknown as SourceManifestEntry[])
    : [];
}

function blocksOf(revision: { blocks?: unknown }): ArtifactBlock[] {
  return Array.isArray(revision.blocks) ? (revision.blocks as unknown as ArtifactBlock[]) : [];
}

/** Manifest entries that are lineage (the project row), never a citation. */
function lineageOf(manifest: SourceManifestEntry[]): QualityManifestRef[] {
  return manifest
    .filter((m) => m.sourceType === 'project')
    .map((m) => ({ sourceType: m.sourceType, sourceId: m.sourceId, label: m.label }));
}

/**
 * App-owned certainty for a manifest source, from its source TYPE alone.
 * Register rows are the application's own current state; a message, document or
 * attached file is a source that SAYS this (observed). Anything unrecognised
 * fails closed to unknown.
 */
export function projectedSourceEpistemic(sourceType: string): EvidenceEpistemic {
  switch (sourceType) {
    case 'task':
    case 'risk':
    case 'rfi':
    case 'deliverable':
    case 'event':
    case 'meeting_minutes':
    case 'assertion':
      return 'confirmed';
    case 'communication':
    case 'document':
    case 'attachment':
    case 'source':
    case 'note':
      return 'observed';
    default:
      return 'unknown';
  }
}

/**
 * The evidence-vocabulary source type for an artifact-manifest type. A Notebook
 * source is recorded on the manifest as `sourceType: "source"`, but the evidence
 * vocabulary (and therefore the validator's admissibility set) names it
 * `document` — map it rather than widening the shared vocabulary. Anything else
 * passes through unchanged and is admitted only if the vocabulary recognises it.
 */
function evidenceTypeForManifest(sourceType: string): EvidenceSourceType {
  return (sourceType === 'source' ? 'document' : sourceType) as EvidenceSourceType;
}

function projectedSources(manifest: SourceManifestEntry[]): QualitySource[] {
  return manifest.map((m) => ({
    id: m.sourceId,
    // The manifest's own type vocabulary is broader than the evidence one
    // (`project`, `note`, `contact`, `cost_estimate`, and `source` for a Notebook
    // document); the validator's admissibility set decides what may be cited, so
    // an out-of-vocabulary type simply cannot be admitted. The cast is app-owned,
    // not a claim.
    sourceType: evidenceTypeForManifest(m.sourceType),
    epistemic: projectedSourceEpistemic(m.sourceType),
    evidenceBasis: (m.evidenceBasis ?? 'unknown') as EvidenceBasis,
    sourceClass: m.sourceClass,
    manifestEligible: true,
    openDecision: false,
    label: m.label,
  }));
}

/** The source ids a citation block names, whichever kind it is. */
function citationIds(block: ArtifactBlock): string[] {
  if (block.type === 'source_reference') return block.sourceId ? [block.sourceId] : [];
  if (block.type === 'entity_reference') return block.entityId ? [block.entityId] : [];
  return [];
}

/**
 * Every source id the document names outside a paragraph citation — a
 * `visual_evidence` image, or a standalone reference block. These count as
 * referenced for the manifest-unused check.
 */
function directlyReferencedSourceIds(blocks: ArtifactBlock[]): string[] {
  const ids: string[] = [];
  for (const block of blocks) {
    if (block.type === 'visual_evidence' && block.sourceId) ids.push(block.sourceId);
    else if (block.type === 'source_reference' && block.sourceId) ids.push(block.sourceId);
    else if (block.type === 'entity_reference' && block.entityId) ids.push(block.entityId);
  }
  return ids;
}

/** A run of adjacent list blocks, so only genuinely adjacent lists can fragment. */
function projectedLists(blocks: ArtifactBlock[]): QualityList[] {
  const out: QualityList[] = [];
  let role = 'document';
  let run: QualityList[] = [];
  const flush = () => {
    // A run of two or more truly adjacent lists is what fragmentation means.
    if (run.length >= 2) {
      if (out.length > 0) {
        // A spacer that can never satisfy the one-item adjacency rule, so two
        // runs a paragraph apart are never compared to each other.
        out.push({ blockId: '', type: 'bullet_list', itemCount: 0, role: '__gap__', provenance: '__gap__' });
      }
      out.push(...run);
    }
    run = [];
  };
  for (const block of blocks) {
    if (block.type === 'heading') {
      flush();
      role = String(block.text ?? '').trim().toLowerCase().slice(0, 80) || 'document';
      continue;
    }
    if (block.type === 'bullet_list' || block.type === 'numbered_list' || block.type === 'checklist') {
      const items = Array.isArray(block.items) ? block.items : [];
      run.push({ blockId: block.id, type: block.type, itemCount: items.length, role, provenance: 'document' });
      continue;
    }
    flush();
  }
  flush();
  return out;
}

/** The citations declared by the document, per evidence-bearing assertion. */
function projectedFindings(blocks: ArtifactBlock[], sources: QualitySource[]): QualityFinding[] {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const findings: QualityFinding[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.type !== 'paragraph' && block.type !== 'callout') continue;
    const ids: string[] = [];
    for (let j = i + 1; j < blocks.length; j++) {
      const next = blocks[j];
      if (next.type !== 'source_reference' && next.type !== 'entity_reference') break;
      ids.push(...citationIds(next));
    }
    if (ids.length === 0) continue; // ordinary prose is not a formal claim
    const cited = ids.map((id) => byId.get(id)).filter((s): s is QualitySource => Boolean(s));
    findings.push({
      statementId: block.id,
      blockId: block.id,
      text: block.text,
      epistemic: weakestEpistemic(cited.map((s) => s.epistemic)),
      evidenceBasis: (cited[0]?.evidenceBasis ?? 'unknown') as EvidenceBasis,
      sourceIds: ids,
      openDecision: cited.some((s) => s.openDecision === true),
    });
  }
  return findings;
}

/**
 * Project a stored revision into the validator's input, using only app-owned
 * facts. `manifest` is the revision's FULL provenance (the grounding bundle the
 * app put in front of the model plus everything the document links); the
 * validator is handed the derived PUBLICATION manifest — cited evidence plus the
 * required project lineage — with the full provenance carried alongside so a
 * citation can still be traced to what the document was actually built from.
 */
export function projectArtifactQuality(revision: {
  blocks?: unknown;
  sourceManifest?: unknown;
}): { input: QualityInput; report: QualityReport } {
  const manifest = manifestOf(revision);
  const blocks = blocksOf(revision);
  const sources = projectedSources(manifest);
  const input = buildArtifactQualityInput(
    sources,
    manifest,
    projectedFindings(blocks, sources),
    projectedLists(blocks),
    directlyReferencedSourceIds(blocks)
  );
  return { input, report: evaluateWorkProductQuality(input) };
}

function buildArtifactQualityInput(
  sources: QualitySource[],
  manifest: SourceManifestEntry[],
  findings: QualityFinding[],
  lists: QualityList[],
  additionalReferencedSourceIds: string[] = []
): QualityInput {
  const lineage = lineageOf(manifest);
  // The PUBLICATION manifest — the evidence the document actually cites, in
  // cited order, plus the required project lineage. The revision keeps its full
  // provenance (the grounding bundle: every record the app put in front of the
  // model); publication is validated against this derived citation/lineage set,
  // so a grounding record the document did not USE is never an error — while a
  // citation the provenance never contained still is (see `provenance`).
  const publicationManifest = buildQualityManifest(findings, sources, lineage);
  return {
    findings,
    sources,
    manifest: publicationManifest,
    provenance: manifest.map((m) => ({ sourceType: m.sourceType, sourceId: m.sourceId, label: m.label })),
    lists,
    requiredLineage: lineage,
    additionalReferencedSourceIds,
  };
}

/**
 * Run the gate for a revision. When `declaration` is present it is used whole
 * (the formal path that holds structured findings); otherwise the app-owned
 * projection is used.
 */
export function runArtifactQualityGate(
  revision: { blocks?: unknown; sourceManifest?: unknown },
  declaration?: ArtifactQualityDeclaration
): QualityReport {
  const manifest = manifestOf(revision);
  const blocks = blocksOf(revision);
  if (declaration) {
    const input = buildArtifactQualityInput(
      declaration.sources,
      manifest,
      declaration.findings,
      declaration.lists ?? [],
      directlyReferencedSourceIds(blocks)
    );
    return evaluateWorkProductQuality(input);
  }
  return projectArtifactQuality(revision).report;
}

/** The manifest the gate would accept — referenced evidence plus lineage only. */
export function qualityAcceptedManifest(
  revision: { blocks?: unknown; sourceManifest?: unknown },
  declaration?: ArtifactQualityDeclaration
): QualityManifestRef[] {
  const manifest = manifestOf(revision);
  const lineage = lineageOf(manifest);
  if (declaration) {
    return buildQualityManifest(declaration.findings, declaration.sources, lineage);
  }
  const blocks = blocksOf(revision);
  const sources = projectedSources(manifest);
  return buildQualityManifest(projectedFindings(blocks, sources), sources, lineage);
}

/** Human-readable issue list for the refusal message (Icelandic, then English). */
export function formatQualityIssues(report: QualityReport, is: boolean): string {
  const lines = report.issues.map((issue: QualityIssue) => `  • [${issue.code}] ${issue.message}`);
  const header = is
    ? `Formleg gæðaprófun á vinnuskjali mistókst (${report.issues.length} atriði). Skjalið var ekki gefið út:`
    : `Formal work product quality check failed (${report.issues.length} issue(s)). The document was not published:`;
  return `${header}\n${lines.join('\n')}\n\n${is ? 'Engu var breytt.' : 'Nothing was changed.'}`;
}
