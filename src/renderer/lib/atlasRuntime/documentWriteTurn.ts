/**
 * A document-context turn that ALSO asks for a durable work product must not be
 * placed on the read-only `<RESULT>` road.
 *
 * Reported live (the first real construction pilot): with two Notebook images
 * selected and an explicit "Create a NEW WORK PRODUCT / ARTIFACT … Actually
 * CREATE the Work Product Artifact", Atlas returned
 * "✓ Analysis complete — results shown in results panel." and no Artifact. The
 * capability router had decided the turn WAS a document write — and two other
 * layers forbade the tool call:
 *
 *   1. the Notebook chat's prompt says "Do NOT use action blocks or tool calls"
 *      (`[DOCUMENT ANALYSIS MODE]`), and
 *   2. `agentController`'s heavy branch appends "Do NOT use show_result or
 *      action blocks" for any document-context cloud turn.
 *
 * So the model was told to create a document and forbidden the only channel
 * that could. This module owns the two deterministic decisions that keep a
 * document WRITE turn on the tool-capable road:
 *
 *   • `isDocumentWriteCapability` — which capability targets make it a write;
 *   • `rewriteReadOnlyDocumentInstruction` — replace the read-only instruction
 *     in the turn's own message with the app's create instruction (cloud) or an
 *     honest limitation (local), never leaving both instructions together.
 *
 * Pure: no IPC, no store, no model. The executor, the write envelope and
 * `wasApplied()` remain the authority; this only decides what the model is told.
 */

/** The slice of a `CapabilityDecision` this module needs. */
export interface DocumentWriteCapabilityLike {
  target?: string;
  tasksFromDocument?: boolean;
}

/**
 * A document write is a document turn whose capability permits or asks for a
 * write: creating, editing or publishing the work product, or creating the
 * tasks the document describes. `review_source_material` is deliberately NOT
 * included — Yfirferð keeps its intake behaviour — and a review that also asks
 * for a work product routes to `create_artifact` (the durable-noun rule).
 */
export function isDocumentWriteCapability(
  capability: DocumentWriteCapabilityLike | null | undefined
): boolean {
  const target = capability?.target;
  return (
    target === 'create_artifact' ||
    target === 'edit_artifact' ||
    target === 'publish_artifact' ||
    capability?.tasksFromDocument === true
  );
}

/**
 * The correction-family signal for the claim check: an artifact write is
 * corrected with document wording, a canonical write with row wording.
 */
export function claimWriteFamilyFor(
  capability: DocumentWriteCapabilityLike | null | undefined
): 'artifact' | 'register' {
  const target = capability?.target;
  if (
    target === 'create_artifact' ||
    target === 'edit_artifact' ||
    target === 'publish_artifact'
  ) {
    return 'artifact';
  }
  return 'register';
}

export const DOCUMENT_WRITE_INSTRUCTION_CLOUD =
  '\n\nTHIS REQUEST ALSO ASKS FOR A DURABLE WORK PRODUCT. Use the document content above as the ' +
  'evidence base and create it NOW by emitting one action block that calls `create_artifact` ' +
  '(title, artifactType, and complete `blocks`). Do not answer with the analysis alone and do not ' +
  'leave the work product only in a results panel. Anything the sources do not establish belongs ' +
  'in the document as an explicit unknown, never as an invented fact.';

export const DOCUMENT_WRITE_INSTRUCTION_LOCAL =
  '\n\nTHIS REQUEST ASKS FOR A DURABLE WORK PRODUCT, WHICH THE LOCAL MODEL CANNOT AUTHOR. Say ' +
  'plainly that creating or changing the document needs the cloud model (Settings → AI), and do ' +
  'not claim any document exists. If the user wants the analysis as prose instead, give it.';

/**
 * The provenance entries for the Notebook documents a turn was built from.
 *
 * The UI puts their content in the prompt; the revision a write produces may
 * therefore claim them as sources, and the published "Built from N …" note
 * counts what was really shown rather than what happened to exist. Ids and
 * labels only — never content, and nothing here is authority.
 *
 * `sourceType` is `'source'`: the provenance vocabulary IS the app's entity
 * vocabulary (`ARTIFACT_ENTITY_TYPES` in `src-tauri/src/commands/artifacts.rs`)
 * and a notebook document maps to `source` there — the same mapping
 * `evidence/selection.ts` uses. A bespoke type is refused by Rust at write time
 * ("source manifest entry N names an unknown source type"), and it was: the
 * native journey caught this before any fixture could.
 */
export function notebookSourceManifestEntries(sourceDocuments: unknown): Array<{
  sourceType: string;
  sourceId: string;
  label?: string;
  note: string;
}> {
  if (!Array.isArray(sourceDocuments)) return [];
  const out: Array<{ sourceType: string; sourceId: string; label?: string; note: string }> = [];
  const seen = new Set<string>();
  for (const raw of sourceDocuments) {
    if (!raw || typeof raw !== 'object') continue;
    const doc = raw as { id?: unknown; name?: unknown };
    const id = typeof doc.id === 'string' ? doc.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof doc.name === 'string' ? doc.name.trim() : '';
    out.push({
      sourceType: 'source',
      sourceId: id,
      ...(name ? { label: name } : {}),
      note: 'notebook source supplied to this turn',
    });
  }
  return out;
}

/**
 * The read-only instructions a document-analysis prompt can carry, and the
 * instruction that replaces them on a write turn. The heavy branch rewrites the
 * show_result phrasings for its own `<RESULT>` road (`agentController`), so the
 * same shapes are matched here.
 */
const READ_ONLY_INSTRUCTION_PATTERNS: RegExp[] = [
  // The whole OUTPUT FORMAT block, whichever branch produced it — the `<RESULT>`
  // template and the prohibition go together, and leaving the template behind
  // still steers the model away from the action block.
  /OUTPUT FORMAT \(CRITICAL\):[\s\S]{0,400}?Use ONLY the <RESULT> XML tags above\./gi,
  /## OUTPUT FORMAT \(CRITICAL\)[\s\S]{0,400}?Use ONLY the <RESULT> XML tags above\./gi,
  /Do NOT use action blocks or tool calls\.\s*Use ONLY the <RESULT> XML tags above\./gi,
  /Output your complete analysis between <RESULT> and <\/RESULT> tags\./gi,
  /Output the full analysis between <RESULT> and <\/RESULT> tags\./gi,
  /Produce a thorough, source-grounded analysis, then call show_result with the complete Markdown output\./gi,
  /When done,?\s*call show_result[^.]*\./gi,
  /Call show_result[^.]*\./gi,
];

/**
 * Replace the read-only instruction in the TURN'S OWN message (the last user
 * message) — never history — with the create instruction. Returns the message
 * list unchanged when there is nothing to rewrite.
 */
export function rewriteReadOnlyDocumentInstruction<T extends { role: string; content: string }>(
  messages: T[],
  runtime: 'cloud' | 'local'
): T[] {
  const instruction =
    runtime === 'cloud' ? DOCUMENT_WRITE_INSTRUCTION_CLOUD : DOCUMENT_WRITE_INSTRUCTION_LOCAL;
  let lastUser = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      lastUser = i;
      break;
    }
  }
  if (lastUser === -1) return messages;
  const original = messages[lastUser].content;
  let rewritten = original;
  for (const pattern of READ_ONLY_INSTRUCTION_PATTERNS) {
    rewritten = rewritten.replace(pattern, instruction);
  }
  if (rewritten === original) return messages;
  return messages.map((m, i) => (i === lastUser ? { ...m, content: rewritten } : m));
}
