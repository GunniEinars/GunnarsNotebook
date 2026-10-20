/**
 * FORMAL WORK PRODUCT QUALITY — the deterministic gate a formal document must
 * pass before it may be declared final.
 *
 * The failure this exists for: a model-authored work product can UPGRADE
 * UNCERTAINTY. A source that says "material unknown" becomes a paragraph that
 * says "the wall is metal cladding"; an OPEN relocation decision becomes "the
 * services must be disconnected and moved"; a hedged observation becomes a
 * confirmed fact. The words are fluent and the document is wrong in the precise
 * way a contract document must never be wrong.
 *
 * WHAT THIS IS
 *
 * A pure, deterministic validator over an app-owned model of a formal work
 * product: the findings it declares, the evidence sources it was built from,
 * and the manifest it proposes. It compares the DECLARED output semantics
 * against the SOURCE metadata — never free-text truth. It does not attempt
 * arbitrary NLP; it requires every evidence-bearing finding to carry structured
 * metadata (epistemic classification, evidence basis, source ids) and fails
 * closed when that metadata is absent or inconsistent with the sources.
 *
 * The model is not asked to be perfect. The APPLICATION prevents low-quality
 * formal output from becoming verified final work.
 *
 * Pure: no IPC, no store, no model. The Stage-5 vocabulary is imported, never
 * retyped.
 */

import type {
  EvidenceBasis,
  EvidenceEpistemic,
  EvidenceSourceType,
  SourceClass,
} from '../evidence/types';

/**
 * The issue taxonomy. The first six are the required categories; the seventh
 * is the fail-closed case when the model omits the metadata the contract
 * demands (without it, none of the other checks can run — which must not read
 * as "no problems found").
 */
export type QualityIssueCode =
  | 'EPISTEMIC_UPGRADE'
  | 'MISSING_TRACEABILITY'
  | 'UNUSED_MANIFEST_SOURCE'
  | 'LIST_FRAGMENTATION'
  | 'UNSUPPORTED_ASSERTION'
  | 'OPEN_DECISION_UPGRADED'
  | 'MISSING_QUALITY_METADATA';

export type QualitySeverity = 'error' | 'warning';

/**
 * One issue. Shape follows the brief: which code, how severe, which block, and
 * (when the finding is known) its statement id and cited sources.
 */
export interface QualityIssue {
  code: QualityIssueCode;
  severity: QualitySeverity;
  blockId: string;
  statementId?: string;
  sourceIds?: string[];
  message: string;
}

export interface QualityReport {
  passed: boolean;
  issues: QualityIssue[];
}

/**
 * A source the work product was built from. Structurally the Stage-5
 * `EvidenceCandidate`'s provenance half — enough to judge a citation, and
 * nothing more. `openDecision` is the STRUCTURAL open/unresolved marker (F6):
 * a source that records a decision not yet made.
 */
export interface QualitySource {
  id: string;
  sourceType: EvidenceSourceType;
  epistemic: EvidenceEpistemic;
  evidenceBasis: EvidenceBasis;
  sourceClass?: SourceClass;
  /** Only a manifest-eligible source may be cited as evidence. */
  manifestEligible: boolean;
  /** True when the source records an UNRESOLVED decision or open question. */
  openDecision?: boolean;
  /** Display label, for messages only. */
  label?: string;
}

/**
 * A formal finding the generated work product declares. Every field except
 * `text` and the identity is required for an evidence-bearing finding; the
 * validator fails closed when they are absent.
 */
export interface QualityFinding {
  statementId: string;
  blockId: string;
  text: string;
  epistemic?: EvidenceEpistemic;
  evidenceBasis?: EvidenceBasis;
  sourceIds?: string[];
  /**
   * False for a heading, a label or a derived non-assertive line. Defaults to
   * TRUE: a paragraph that says something is an assertion until it declares
   * otherwise, and an undeclared assertion is exactly what this gate guards.
   */
  evidenceBearing?: boolean;
  /** True when the finding itself states the matter is unresolved/open. */
  openDecision?: boolean;
}

/**
 * One list in document order, so adjacent fragmentation is computable. Two
 * one-item lists merge only when type, semantic role AND provenance agree — a
 * different role or provenance is a deliberate separation, never fragmentation.
 */
export interface QualityList {
  blockId: string;
  type: 'bullet_list' | 'numbered_list' | 'checklist';
  itemCount: number;
  /** The heading / section role the list serves (e.g. "scope", "risks"). */
  role: string;
  /** Provenance category (source type, or "authored"). Differing values never merge. */
  provenance: string;
}

/** A manifest entry as proposed (mirrors `EvidenceManifestEntry`'s identity). */
export interface QualityManifestRef {
  sourceType: string;
  sourceId: string;
  label?: string;
}

export interface QualityInput {
  findings: QualityFinding[];
  sources: QualitySource[];
  /** The final manifest the candidate proposes. */
  manifest: QualityManifestRef[];
  /**
   * The FULL record of what the candidate was built from (the grounding bundle),
   * when it differs from `manifest`. `manifest` is the PUBLICATION manifest
   * (cited evidence + required lineage); `provenance` is everything the document
   * was given. When present, a cited source must be traceable to the provenance
   * — a document may only cite what it was actually shown. When omitted,
   * `provenance` defaults to `manifest` (the pre-existing contract).
   */
  provenance?: QualityManifestRef[];
  /** Lists in document order (optional; when absent, no fragmentation check). */
  lists?: QualityList[];
  /**
   * Manifest entries that must remain regardless of citations — Artifact
   * lineage (the project row, the artifact's own identity). Exempt from
   * UNUSED_MANIFEST_SOURCE.
   */
  requiredLineage?: QualityManifestRef[];
  /**
   * Source ids a non-finding block references — a `visual_evidence` image names
   * its source directly, with no prose citation. They count as referenced so a
   * document that embeds a source is never told the manifest lists it unused.
   * Additive and app-owned; the citation-based checks are unchanged.
   */
  additionalReferencedSourceIds?: string[];
}

/**
 * Certainty strength, used ONLY for upgrade detection. The examples the brief
 * fixes decide this order: a source that is `unknown` cannot become `confirmed`;
 * a source that is `inferred` cannot become `observed`. So `observed` (the
 * source says it) outranks `inferred` (the app derived it) here, and a claim
 * may never be stronger than its weakest cited source.
 */
const EPISTEMIC_RANK: Record<EvidenceEpistemic, number> = {
  unknown: 0,
  tentative: 1,
  inferred: 2,
  observed: 3,
  confirmed: 4,
};

/**
 * The source identities admissible as formal evidence (F4). A photo, document,
 * drawing/file, site observation, register row or promoted/user-confirmed
 * assertion. `material` (a paste) and `open_loop` (assistant memory) are never
 * project records and are excluded by `manifestEligible` anyway; this set is
 * the explicit allow-list so a new, ineligible type cannot slip in.
 */
const ADMISSIBLE_SOURCE_TYPES: ReadonlySet<EvidenceSourceType> = new Set<EvidenceSourceType>([
  'task',
  'risk',
  'rfi',
  'deliverable',
  'event',
  'meeting_minutes',
  'communication',
  'document',
  'attachment',
  'assertion',
]);

export function isAdmissibleSource(source: QualitySource): boolean {
  return source.manifestEligible && ADMISSIBLE_SOURCE_TYPES.has(source.sourceType);
}

/**
 * The weakest certainty among the given states. The artifact projection uses it
 * so a formal claim can never be declared more certain than the evidence it
 * cites — the conservative direction, and the same ordering `evaluate` uses.
 */
export function weakestEpistemic(values: readonly EvidenceEpistemic[]): EvidenceEpistemic {
  let weakest: EvidenceEpistemic | null = null;
  for (const v of values) {
    if (!(v in EPISTEMIC_RANK)) return 'unknown';
    if (weakest === null || EPISTEMIC_RANK[v] < EPISTEMIC_RANK[weakest]) weakest = v;
  }
  return weakest ?? 'unknown';
}

const isEvidenceBearing = (f: QualityFinding): boolean => f.evidenceBearing !== false;

const validEpistemic = (v: unknown): v is EvidenceEpistemic =>
  typeof v === 'string' && v in EPISTEMIC_RANK;

/**
 * Evaluate one formal work product candidate. Deterministic: same input, same
 * report, in the same order.
 */
export function evaluateWorkProductQuality(input: QualityInput): QualityReport {
  const issues: QualityIssue[] = [];
  const sourceById = new Map<string, QualitySource>();
  for (const s of input.sources) sourceById.set(s.id, s);

  const lineageIds = new Set((input.requiredLineage ?? []).map((l) => l.sourceId));
  const manifestIds = new Set(input.manifest.map((m) => m.sourceId));
  // What the candidate was actually built from. `manifest` is the publication
  // manifest (cited evidence + lineage); provenance is the full grounding
  // bundle. A citation must be traceable to provenance; the UNUSED check is
  // about the publication manifest. When provenance is absent it defaults to
  // `manifest`, preserving the original single-manifest contract.
  const provenanceIds = new Set((input.provenance ?? input.manifest).map((m) => m.sourceId));
  const referencedEligible = new Set<string>(input.additionalReferencedSourceIds ?? []);

  // ── Required lineage must be present (F5) ─────────────────────────────────
  // The project row is lineage, not evidence: it must survive into the
  // manifest whatever the document cites. A manifest that has dropped a
  // required lineage entry is not traceable and is refused.
  for (const lineage of input.requiredLineage ?? []) {
    if (!manifestIds.has(lineage.sourceId)) {
      issues.push({
        blockId: '',
        code: 'MISSING_TRACEABILITY',
        severity: 'error',
        sourceIds: [lineage.sourceId],
        message:
          `The required lineage source "${lineage.label ?? lineage.sourceId}" is missing from the manifest. ` +
          'A formal document must keep its project lineage.',
      });
    }
  }

  for (const finding of input.findings) {
    const base = { blockId: finding.blockId, statementId: finding.statementId };
    const cited = finding.sourceIds ?? [];

    if (!isEvidenceBearing(finding)) {
      // A heading / label / derived line asserts nothing; provenance is not
      // required. It still contributes no manifest reference.
      continue;
    }

    // ── Fail closed on omitted metadata (F3) ────────────────────────────────
    if (!validEpistemic(finding.epistemic) || !finding.evidenceBasis) {
      issues.push({
        ...base,
        code: 'MISSING_QUALITY_METADATA',
        severity: 'error',
        sourceIds: cited,
        message:
          `"${truncate(finding.text)}" carries no ${!validEpistemic(finding.epistemic) ? 'epistemic classification' : 'evidence basis'}. ` +
          'A formal finding must declare its certainty and basis; quality cannot be verified without it.',
      });
      continue;
    }

    // Resolve citations. A citation to a non-eligible or unknown source cannot
    // be traced to canonical evidence.
    const resolved = cited
      .map((id) => sourceById.get(id))
      .filter((s): s is QualitySource => Boolean(s));
    const admitted = resolved.filter(isAdmissibleSource);

    if (cited.length === 0) {
      if (finding.epistemic === 'unknown') {
        // Explicitly labelled unsupported/unknown — allowed, and it claims
        // nothing stronger than it can support.
      } else {
        issues.push({
          ...base,
          code: 'UNSUPPORTED_ASSERTION',
          severity: 'error',
          message:
            `"${truncate(finding.text)}" asserts a ${finding.epistemic} fact but cites no source. ` +
            'Evidence-bearing findings must cite canonical evidence, or be labelled unknown.',
        });
      }
      continue;
    }

    if (admitted.length === 0) {
      issues.push({
        ...base,
        code: 'MISSING_TRACEABILITY',
        severity: 'error',
        sourceIds: cited,
        message:
          `"${truncate(finding.text)}" cites ${cited.join(', ')} but none is a traceable canonical source ` +
          '(an unknown id, or a type that is not admissible evidence).',
      });
      continue;
    }

    for (const s of admitted) referencedEligible.add(s.id);

    // ── Epistemic preservation (F2) ─────────────────────────────────────────
    const floor = Math.min(...admitted.map((s) => EPISTEMIC_RANK[s.epistemic]));
    if (EPISTEMIC_RANK[finding.epistemic] > floor) {
      const weakest = admitted.find((s) => EPISTEMIC_RANK[s.epistemic] === floor)!;
      issues.push({
        ...base,
        code: 'EPISTEMIC_UPGRADE',
        severity: 'error',
        sourceIds: admitted.map((s) => s.id),
        message:
          `"${truncate(finding.text)}" claims "${finding.epistemic}" but its source ` +
          `"${weakest.label ?? weakest.id}" is only "${weakest.epistemic}". ` +
          'A generated statement must never claim a higher certainty than its evidence.',
      });
    }

    // ── Open decision preservation (F6) ─────────────────────────────────────
    const openCited = admitted.filter((s) => s.openDecision === true);
    if (openCited.length > 0 && finding.openDecision !== true) {
      // A stronger source may legitimately resolve it — but a resolver must be
      // a source that actually speaks (observed or confirmed), not a derived
      // or tentative one.
      const resolver = admitted.find(
        (s) => s.openDecision === false && EPISTEMIC_RANK[s.epistemic] >= EPISTEMIC_RANK.observed
      );
      if (!resolver) {
        issues.push({
          ...base,
          code: 'OPEN_DECISION_UPGRADED',
          severity: 'error',
          sourceIds: openCited.map((s) => s.id),
          message:
            `"${truncate(finding.text)}" presents a resolved matter, but source ` +
            `"${openCited[0].label ?? openCited[0].id}" records it as OPEN. ` +
            'An unresolved decision must remain unresolved unless a stronger source resolves it.',
        });
      }
    }

    // ── Manifest consistency (F5) ───────────────────────────────────────────
    // A cited, eligible source must be traceable to the provenance — the records
    // the document was actually built from. A citation the provenance never
    // contained is a fabricated source, and is refused.
    const missingFromManifest = admitted.filter((s) => !provenanceIds.has(s.id));
    if (missingFromManifest.length > 0) {
      issues.push({
        ...base,
        code: 'MISSING_TRACEABILITY',
        severity: 'error',
        sourceIds: missingFromManifest.map((s) => s.id),
        message:
          `"${truncate(finding.text)}" cites ${missingFromManifest.map((s) => s.id).join(', ')} ` +
          'which the recorded provenance does not contain. Every cited source must be traceable from what the document was built from.',
      });
    }
  }

  // ── Manifest carries nothing unused (F5) ──────────────────────────────────
  const unused = input.manifest.filter(
    (m) => !referencedEligible.has(m.sourceId) && !lineageIds.has(m.sourceId)
  );
  if (unused.length > 0) {
    issues.push({
      blockId: '',
      code: 'UNUSED_MANIFEST_SOURCE',
      severity: 'error',
      sourceIds: unused.map((m) => m.sourceId),
      message:
        `The manifest lists ${unused.length} source(s) no finding references ` +
        `(${unused.map((m) => m.sourceId).join(', ')}). The manifest is the referenced evidence, ` +
        'not everything that was passed to the model.',
    });
  }

  // ── List structure (F7) ───────────────────────────────────────────────────
  const lists = input.lists ?? [];
  for (let i = 1; i < lists.length; i++) {
    const prev = lists[i - 1];
    const cur = lists[i];
    if (
      prev.itemCount === 1 &&
      cur.itemCount === 1 &&
      prev.type === cur.type &&
      prev.role === cur.role &&
      prev.provenance === cur.provenance
    ) {
      issues.push({
        blockId: cur.blockId,
        code: 'LIST_FRAGMENTATION',
        severity: 'error',
        message:
          `Adjacent one-item ${cur.type.replace('_', ' ')}s share role "${cur.role}" and provenance ` +
          `"${cur.provenance}" (blocks ${prev.blockId}, ${cur.blockId}). Merge them, or give them ` +
          'distinct roles/provenance so the separation is meaningful.',
      });
    }
  }

  const passed = issues.every((i) => i.severity !== 'error');
  return { passed, issues };
}

/**
 * Build the FINAL manifest from the findings actually accepted (F5): the union
 * of cited, admitted source ids in first-cited order, plus the required
 * lineage. Deliberately NOT the sources that were merely available.
 */
export function buildQualityManifest(
  findings: QualityFinding[],
  sources: QualitySource[],
  requiredLineage: QualityManifestRef[] = []
): QualityManifestRef[] {
  const sourceById = new Map(sources.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const out: QualityManifestRef[] = [];

  for (const lineage of requiredLineage) {
    if (seen.has(lineage.sourceId)) continue;
    seen.add(lineage.sourceId);
    out.push({ ...lineage });
  }

  for (const finding of findings) {
    if (!isEvidenceBearing(finding)) continue;
    for (const id of finding.sourceIds ?? []) {
      const source = sourceById.get(id);
      if (!source || !isAdmissibleSource(source) || seen.has(id)) continue;
      seen.add(id);
      out.push({ sourceType: source.sourceType, sourceId: source.id, label: source.label });
    }
  }

  return out;
}

function truncate(text: string, max = 60): string {
  const t = String(text ?? '').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}
