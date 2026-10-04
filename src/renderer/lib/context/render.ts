/**
 * ATLAS RUNTIME STAGE 6 — DETERMINISTIC CANDIDATE RENDERING.
 *
 * One candidate becomes ONE line of canonical context data. The grammar reuses
 * the Stage-5 conventions rather than inventing a second one:
 *
 *   - [kind:<kind>]<markers><semantic tokens><separators> <body> [id:<id>]
 *
 *   • `[kind:…]` is the Stage-6 candidate kind (app-owned).
 *   • `[model-generated]` is the Stage-5 marker for model synthesis.
 *   • `[origin:…]` names a durable record's origin where known.
 *   • the semantic token cluster `[class:…][<epistemic>][basis:…][currentness:…]`
 *     is emitted by `renderSemanticTokens` from the copied provenance.
 *   • `[relation:<relation>]` carries the real `EntityRelation` when present.
 *   • `<body>` is the ONE untrusted value and goes through
 *     `encodeEvidenceValue`, so it can never open a structural token, forge an
 *     `[id:…]`, emit a line break or claim an epistemic state.
 *   • `[id:<id>]` is the app-owned identity contract, exactly as Stage-5
 *     renders it.
 *
 * Compact, deterministic, one line, no nested JSON. Rendering never alters the
 * stored provenance — it only prints what the candidate already carries.
 */

import { encodeEvidenceValue } from '../evidence/serialize';
import { renderSemanticTokens } from '../evidence/vocabulary';
import type { ContextCandidate } from './types';

export function renderCandidate(candidate: ContextCandidate): string {
  const semantics = renderSemanticTokens({
    sourceClass: candidate.provenance.sourceClass,
    epistemic: candidate.provenance.epistemic,
    evidenceBasis: candidate.provenance.evidenceBasis,
    ...(candidate.provenance.currentness
      ? { currentness: candidate.provenance.currentness }
      : {}),
  });
  const kindToken = `[kind:${candidate.kind}]`;
  const generatedToken = candidate.modelGenerated ? '[model-generated]' : '';
  const originToken = candidate.origin
    ? `[origin:${encodeEvidenceValue(candidate.origin, 48)}]`
    : '';
  const relationToken = candidate.relation ? `[relation:${candidate.relation}]` : '';
  const body = encodeEvidenceValue(candidate.body);
  return `- ${kindToken}${generatedToken}${originToken}${semantics}${relationToken} ${body} [id:${candidate.id}]`;
}
