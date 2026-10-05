/**
 * The project knowledge an artifact is built FROM — retrieved per PURPOSE and
 * put in front of the model BEFORE it writes.
 *
 * Since 3.72.0 this module is the artifact-facing ADAPTER over the evidence
 * selection layer (`lib/evidence/`). The bundle's contract is unchanged —
 * `text`, `manifest`, `sections`, `unavailable` — and the provenance rule is
 * the one 3.69.1 established: the manifest lists only rows the text actually
 * contains. What changed is WHAT is selected:
 *
 *   • **Communications are evidence.** The correspondence ledger — including a
 *     message that answers a named RFI without ever writing its reference —
 *     reaches the document through anchored relatedness.
 *   • **Explicit targets are MUST-INCLUDE.** A row the user named is rendered
 *     first, whatever else scores higher.
 *   • **Budget allocation with anti-starvation.** Every type the work-product
 *     profile names gets a reserved minimum before any type takes its share.
 *   • **Deterministic, explainable ranking.** Request relevance, materiality,
 *     open state and bounded recency — never "newest first", never a model
 *     call.
 *   • **Epistemic state survives.** A hedged message stays hedged; an overdue
 *     marker is the app's own arithmetic and is rendered as such.
 *
 * Everything is project-scoped through the existing commands, every read
 * tolerates failure (a source that cannot be read is NAMED in the bundle), and
 * retrieval grants no authority: artifact writes still go through the write
 * envelope, target resolution, lifecycle gates and `wasApplied()`.
 */

import { tauriAdapter } from '../tauriAdapter';
import { buildEvidenceBundle } from '../evidence';
import { encodeEvidenceValue } from '../evidence/serialize';
import type { EvidenceDiagnostics, EvidenceTarget } from '../evidence/types';
import type { Currentness, EvidenceBasis, EvidenceModality, SourceClass } from '../evidence/types';
import type { AttachmentMaterial, AttachmentSourceLocator } from '../attachments/types';
// STAGE 6 PHASE 7 — durable user memory enters the artifact through the ONE
// ContextBundle (profile `artifact`). Manifest eligibility stays Phase-3-owned
// (origin-based) and is decided INDEPENDENTLY of bundle selection (Step 43).
import { listAssertions } from '../assertions/repository';
import { assertionManifestEligible, assertionToArtifactSource } from '../assertions/artifactSource';
import { buildLiveContextBundle, renderLiveContextBlock } from '../context';
import type { SourceManifestEntry } from './service';

export interface ArtifactContextSection {
  title: string;
  lines: string[];
  /** Canonical rows this section drew from, with their register and label. */
  sources: Array<{
    sourceType: string;
    sourceId: string;
    label?: string;
    /** Phase 4: which file of the parent email the evidence came from. */
    attachment?: AttachmentSourceLocator;
    /** STAGE 5 — deterministic provenance semantics carried onto the manifest. */
    note?: string;
    sourceClass?: SourceClass;
    evidenceBasis?: EvidenceBasis;
    currentness?: Currentness;
    modality?: EvidenceModality;
  }>;
  /** True when the section was capped. */
  truncated?: boolean;
}

export interface ArtifactContextBundle {
  /** The text handed to the model. */
  text: string;
  /** What to store on the revision — only rows the text actually contains. */
  manifest: SourceManifestEntry[];
  sections: ArtifactContextSection[];
  /** Whole sections that could not be read, named honestly. */
  unavailable: string[];
  /** Retrieval diagnostics — counts, budget, references; never content. */
  diagnostics?: EvidenceDiagnostics;
}

export interface ArtifactContextInput {
  projectId: string;
  artifactType: string;
  userRequest?: string;
  /** Present when editing: what the document already says. */
  existingBlocks?: Array<{ id: string; type: string }>;
  /** What a caller explicitly pointed at (e.g. rows the user named). */
  referencedEntities?: Array<{ entityType: string; entityId: string }>;
  /**
   * Rows the app has already resolved for this turn (reference or quoted
   * title). MUST-INCLUDE evidence: they render even when the budget is tight.
   */
  explicitTargets?: EvidenceTarget[];
  /** Character budget for `text`. Defaults to the cloud budget. */
  maxChars?: number;
  /**
   * Phase 4 — attachments the user asked Atlas to read in this conversation
   * (the conversation-scoped material store). They compete as evidence under
   * the same budget; their provenance locator lands in the manifest when the
   * rendered text actually contains them.
   */
  attachments?: AttachmentMaterial[];
  /**
   * STAGE 5 — the artifact being authored/edited. Its own published documents
   * carry `metadata.artifactId` and are excluded from its grounding, so an
   * artifact can never cite itself (Artifact B may still cite A).
   */
  artifactId?: string;
}

/** Hard caps. */
export const CLOUD_CONTEXT_CHARS = 9000;
export const LOCAL_CONTEXT_CHARS = 1500;

/**
 * Preamble values are untrusted text (a project name, a profile note) — they
 * go through the ONE encoding contract (`evidence/serialize.ts`), so they can
 * never open a heading or forge the preamble's own labels. The `[id:…]` on the
 * Project line stays application-emitted.
 */
function label(value: unknown, fallback = ''): string {
  const text = encodeEvidenceValue(value, 200);
  return text || fallback;
}

function clip(value: unknown, max: number): string {
  return encodeEvidenceValue(value, max);
}

async function safeInvoke<T>(command: string, args: Record<string, unknown>): Promise<T | null> {
  try {
    return await tauriAdapter.invoke<T>(command, args);
  } catch {
    return null;
  }
}

/**
 * The project preamble: identity, status and the durable operating profile
 * (contract type, client, phase, priority notes — the facts that never decay
 * and are always relevant to a work product). Not ranked: it is the frame the
 * rest of the evidence is read in.
 */
async function projectPreamble(projectId: string): Promise<ArtifactContextSection | null> {
  const project = await safeInvoke<any>('project_get', { id: projectId });
  if (!project) return null;
  const profile = project?.metadata?.profile ?? {};
  // EVERY value on these lines is untrusted, including the two the first cut of
  // Phase 3C left raw: the project NUMBER is free text typed into the project
  // dialogs, and a profile KEY is whatever `metadata.profile` happens to hold —
  // `update_project` spreads its remaining args into the payload, so a model can
  // write the whole `metadata` blob and the key is not restricted to
  // `projectProfile.ts`'s four fields. Raw, either one forged a `## Could not be
  // read` heading, a second `Project:` line and an `[id:…]` marker ON THE
  // PREAMBLE'S OWN FIRST LINE — the most trusted line in the bundle. The `[id:]`
  // and the labels `Project:`/`Description:`/`status`/`nr` are the application's.
  const lines = [
    `Project: ${label(project.name)} (status ${label(project.status, 'unknown')}${
      project.projectNr ? `, nr ${label(project.projectNr)}` : ''
    }) [id:${project.id}]`,
  ];
  if (project.description) lines.push(`Description: ${clip(project.description, 600)}`);
  for (const [key, value] of Object.entries(profile)) {
    if (value && typeof value === 'string') lines.push(`${label(key, '(field)')}: ${clip(value, 300)}`);
  }
  return {
    title: 'Project',
    lines,
    // The manifest label is PERSISTED on the revision and RENDERED IN THE UI
    // (the Sources drawer), so it must be the project's own text — not the
    // model-context encoding of it. Phase 3C §17 is explicit: "encoding happens
    // only when building model context, never at storage", and routing this one
    // through `label()` put `\"` into a stored, user-visible field for any
    // project whose name carries a quote. Flattened and bounded exactly as
    // `ranking.candidateLabel` does for every other source, for the same reason:
    // a newline in it would forge structure in two places at once.
    sources: [
      {
        sourceType: 'project',
        sourceId: project.id,
        label: String(project.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
        sourceClass: 'application_state',
        evidenceBasis: 'canonical_application_state',
      },
    ],
  };
}

export async function buildArtifactContext(input: ArtifactContextInput): Promise<ArtifactContextBundle> {
  const budget = Math.max(600, input.maxChars ?? CLOUD_CONTEXT_CHARS);

  // The rows the user named: the new explicit-target channel, plus the legacy
  // `referencedEntities` shape the executor used to pass.
  const explicitTargets: EvidenceTarget[] = [
    ...(input.explicitTargets ?? []),
    ...(input.referencedEntities ?? []).map((entity) => ({
      entityType: entity.entityType,
      entityId: entity.entityId,
    })),
  ];

  const preamble = await projectPreamble(input.projectId);
  const preambleChars = preamble ? preamble.lines.join('\n').length + preamble.title.length + 8 : 0;

  const evidence = await buildEvidenceBundle({
    projectId: input.projectId,
    profile: { artifactType: input.artifactType },
    requestText: input.userRequest ?? '',
    explicitTargets,
    maxChars: Math.max(600, budget - preambleChars),
    mode: budget >= CLOUD_CONTEXT_CHARS ? 'cloud' : 'local',
    attachments: input.attachments,
    ...(input.artifactId ? { excludeArtifactId: input.artifactId } : {}),
  });

  const sections: ArtifactContextSection[] = [];
  if (preamble) sections.push(preamble);
  for (const section of evidence.sections) {
    sections.push({
      title: section.title,
      lines: section.lines,
      sources: section.sources,
      truncated: section.truncated,
    });
  }

  const manifest: SourceManifestEntry[] = [];
  const seen = new Set<string>();
  const addSource = (entry: SourceManifestEntry) => {
    if (!entry.sourceId) return;
    // Phase 4: the attachment locator is part of the identity — two files of
    // one message are two provenance facts, not one.
    const attachmentKey = entry.attachment
      ? `:att${entry.attachment.attachmentIndex}:${entry.attachment.contentSha256 ?? ''}`
      : '';
    const key = `${entry.sourceType}:${entry.sourceId}${attachmentKey}`;
    if (seen.has(key)) return;
    seen.add(key);
    manifest.push(entry);
  };
  if (preamble) {
    for (const source of preamble.sources) addSource({ ...source, at: Date.now() });
  }
  for (const entry of evidence.manifest) addSource(entry);

  // STAGE 6 PHASE 7 — durable user memory through the `artifact` profile.
  //
  // RECALL AND CITATION ARE SEPARATE CONCERNS.
  //
  //   • RECALLED MEMORY offers EVERY durable assertion the user holds (a
  //     `user_manual` memory is durable user context and belongs in front of the
  //     model). The bundle's `artifact` profile decides membership and its
  //     producer drops retracted / superseded rows.
  //   • The MANIFEST may cite only an ACTIVE, USER_PROMOTED assertion
  //     (`assertionManifestEligible`), decided from the ROW before the bundle
  //     runs. A `user_manual` row is recalled but never artifact evidence, and
  //     an eligible row stays citable even when the bundle budget drops it — the
  //     bundle can neither grant eligibility nor revoke it (Step 43).
  let recalledMemory = '';
  try {
    const rows = await listAssertions({ projectId: input.projectId, includeGlobal: true, limit: 100 });
    if (rows.length > 0) {
      const memoryBundle = buildLiveContextBundle({
        profile: 'artifact',
        projectId: input.projectId,
        sources: { assertions: rows },
      });
      recalledMemory = renderLiveContextBlock(memoryBundle);
    }
    const eligible = rows.filter(
      (a) => assertionManifestEligible(a) && a.currentness !== 'superseded'
    );
    for (const assertion of eligible) {
      const src = assertionToArtifactSource(assertion);
      addSource({
        sourceType: src.sourceType,
        sourceId: src.sourceId,
        sourceClass: src.sourceClass,
        evidenceBasis: src.evidenceBasis,
        currentness: src.currentness,
        at: Date.now(),
      });
    }
  } catch {
    /* an unreadable assertion store omits the class — never a cross-project read */
  }

  const text = [
    preamble ? [`## ${preamble.title}`, ...preamble.lines].join('\n') : '',
    evidence.text,
    recalledMemory ? `## Recalled memory\n${recalledMemory}` : '',
  ]
    .filter((part) => part && part.trim())
    .join('\n\n');

  return { text, manifest, sections, unavailable: evidence.unavailable, diagnostics: evidence.diagnostics };
}
