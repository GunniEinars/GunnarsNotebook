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
  /** 3.79.0 — the image-inclusion decision for this turn. */
  visualInclusion?: string;
  /** 3.79.2 — the artifact type the router decided for a create. */
  artifact?: { type?: string };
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
  '(title, artifactType, and complete `blocks`). The COMPLETE document goes in this one call — do ' +
  'not create it empty or partial and edit it afterwards, and do not follow it with a publish. ' +
  'Do not answer with the analysis alone and do not leave the work product only in a results panel. ' +
  'Anything the sources do not establish belongs in the document as an explicit unknown, never as an ' +
  'invented fact.';

/**
 * 3.79.23 — the SAME instruction when the effective route supports provider-native
 * tool calling. The only difference is the write MECHANISM: the model CALLS the
 * tool instead of emitting a textual action block. The action-block wording must
 * not be the preferred contract on a native route — telling the model both is
 * what made it elect the fallback on the live edit proof.
 */
export const DOCUMENT_WRITE_INSTRUCTION_CLOUD_NATIVE =
  '\n\nTHIS REQUEST ALSO ASKS FOR A DURABLE WORK PRODUCT. Use the document content above as the ' +
  'evidence base and create it NOW by calling the `create_artifact` tool ' +
  '(title, artifactType, and complete `blocks`). The COMPLETE document goes in this one call — do ' +
  'not create it empty or partial and edit it afterwards, and do not follow it with a publish. ' +
  'Do not answer with the analysis alone and do not leave the work product only in a results panel. ' +
  'Anything the sources do not establish belongs in the document as an explicit unknown, never as an ' +
  'invented fact.';

/**
 * 3.79.2 — the create instruction carries the artifact TYPE the router decided.
 *
 * Live on the 3.79.1 survey: the router had settled `freeform_professional` for
 * the request, but no layer ever told the model the type, and the action-block
 * channel carries no enum — Gemini wrote `"artifactType":"survey"` on one run
 * and `"document"` on another, and both were refused by the executor. The model
 * cannot know a vocabulary nobody showed it; this states it where it acts.
 */
export const DOCUMENT_WRITE_TYPE_NOTE = (decided: string) =>
  `\n\nUse artifactType "${decided}" — the application decided the type from the request; do not invent a type name.`;

/**
 * The instruction follows the CAPABILITY, not the mere presence of a document.
 * Reported by the 3.78.1 independent review: the first version planted the
 * create instruction for every document write, so an edit turn was told to call
 * `create_artifact` (a duplicate document — refused by the document-ops
 * envelope, leaving the requested edit undone) and a "create tasks from the
 * document" turn was told to create an artifact instead of the tasks (which the
 * envelope DOES allow, so the wrong write could land).
 */
export const DOCUMENT_WRITE_INSTRUCTION_EDIT_CLOUD =
  '\n\nTHIS REQUEST EDITS AN EXISTING WORK PRODUCT. Emit one action block that calls `edit_artifact` ' +
  'with a bounded patch for exactly the section, blocks or items the user named — do not recreate ' +
  'the document and do not answer with the analysis alone. If the target is ambiguous, ask; never ' +
  'edit a different document.';

/** 3.79.23 — the edit instruction when native tool calling is enabled. */
export const DOCUMENT_WRITE_INSTRUCTION_EDIT_CLOUD_NATIVE =
  '\n\nTHIS REQUEST EDITS AN EXISTING WORK PRODUCT. Call the `edit_artifact` tool ' +
  'with a bounded patch for exactly the section, blocks or items the user named — do not recreate ' +
  'the document and do not answer with the analysis alone. If the target is ambiguous, ask; never ' +
  'edit a different document.';

export const DOCUMENT_WRITE_INSTRUCTION_PUBLISH_CLOUD =
  '\n\nTHIS REQUEST PUBLISHES A WORK PRODUCT. Emit one action block that calls `publish_artifact`; ' +
  'the application renders and files the formal document. Do not create a second document and do ' +
  'not answer with the analysis alone.';

/** 3.79.23 — the publish instruction when native tool calling is enabled. */
export const DOCUMENT_WRITE_INSTRUCTION_PUBLISH_CLOUD_NATIVE =
  '\n\nTHIS REQUEST PUBLISHES A WORK PRODUCT. Call the `publish_artifact` tool; ' +
  'the application renders and files the formal document. Do not create a second document and do ' +
  'not answer with the analysis alone.';

export const DOCUMENT_WRITE_INSTRUCTION_TASKS =
  '\n\nTHIS REQUEST ASKS FOR PROJECT TASKS DRAWN FROM THE DOCUMENT. Use the document content above ' +
  'as the source and create them NOW by emitting one action block that calls `create_artifact_tasks` ' +
  'with the items the user named (or every action item). Do not create a project, do not create a ' +
  'note or a separate document instead, and do not answer with the analysis alone.';

/** 3.79.23 — the tasks-from-document instruction when native tool calling is enabled. */
export const DOCUMENT_WRITE_INSTRUCTION_TASKS_NATIVE =
  '\n\nTHIS REQUEST ASKS FOR PROJECT TASKS DRAWN FROM THE DOCUMENT. Use the document content above ' +
  'as the source and create them NOW by calling the `create_artifact_tasks` tool ' +
  'with the items the user named (or every action item). Do not create a project, do not create a ' +
  'note or a separate document instead, and do not answer with the analysis alone.';

export const DOCUMENT_WRITE_INSTRUCTION_LOCAL =
  '\n\nTHIS REQUEST ASKS FOR A DURABLE WORK PRODUCT, WHICH THE LOCAL MODEL CANNOT AUTHOR. Say ' +
  'plainly that creating or changing the document needs the cloud model (Settings → AI), and do ' +
  'not claim any document exists. If the user wants the analysis as prose instead, give it.';

/**
 * 3.79.0 — the image-inclusion clause, appended to whichever create/edit
 * instruction this turn uses.
 *
 * Reported live: with the two survey photographs selected and the request
 * saying "Include the photographs as visual evidence in the Work Product", the
 * model created the document and wrote the images' NAMES into prose — no
 * `visual_evidence` block at all. The capability line carried the rule, but the
 * create instruction is the sentence the model acts on, so the inclusion
 * decision travels WITH it, naming the exact block shape and pointing at the
 * canonical-id list appended to the same message.
 *
 * The negative direction narrows and only narrows.
 */
export const VISUAL_INCLUDE_CLAUSE =
  '\n\nTHE REQUEST ASKS FOR THE SOURCE IMAGES IN THE DOCUMENT: for each image source listed under ' +
  '"NOTEBOOK SOURCES THIS REQUEST WAS BUILT FROM" (if that list is absent, for each image document in ' +
  'the content above), add a `visual_evidence` block next to the section that relies on it — ' +
  '{"id":"<short unique id>","type":"visual_evidence","sourceType":"source","sourceId":"<the listed ' +
  'sourceId, exactly as written>","caption":"<what the photograph shows>","viewLabel":"<short side/area label>"}. ' +
  'Every image the request covers gets its own block. Never put a file name, path or URL in sourceId.';

export const VISUAL_EXCLUDE_CLAUSE =
  '\n\nThe request asks for a TEXT-ONLY document: do NOT add `visual_evidence` blocks, whatever sources ' +
  'are available.';

/** The instruction for THIS turn's capability and runtime. One decision, one owner. */
export function documentWriteInstruction(
  capability: DocumentWriteCapabilityLike | null | undefined,
  runtime: 'cloud' | 'local',
  /**
   * 3.79.23 — the effective route supports provider-native tool calling, so the
   * instruction names the TOOL: on such a route the action block is only the
   * fallback, and presenting it as the preferred write contract is the ambiguity
   * this release removes. Textual (the default) is unchanged.
   */
  nativeTools = false
): string {
  // Tasks from a document are canonical task writes the LOCAL model can do
  // (`create_artifact_tasks` is in the local catalogue), so this is the one
  // document-write target that stays executable on an explicit Local stack.
  if (capability?.tasksFromDocument === true)
    return nativeTools ? DOCUMENT_WRITE_INSTRUCTION_TASKS_NATIVE : DOCUMENT_WRITE_INSTRUCTION_TASKS;
  if (runtime === 'local') return DOCUMENT_WRITE_INSTRUCTION_LOCAL;
  const target = capability?.target;
  let base: string;
  if (target === 'edit_artifact') {
    base = nativeTools
      ? DOCUMENT_WRITE_INSTRUCTION_EDIT_CLOUD_NATIVE
      : DOCUMENT_WRITE_INSTRUCTION_EDIT_CLOUD;
  } else if (target === 'publish_artifact') {
    base = nativeTools
      ? DOCUMENT_WRITE_INSTRUCTION_PUBLISH_CLOUD_NATIVE
      : DOCUMENT_WRITE_INSTRUCTION_PUBLISH_CLOUD;
  } else {
    base =
      (nativeTools ? DOCUMENT_WRITE_INSTRUCTION_CLOUD_NATIVE : DOCUMENT_WRITE_INSTRUCTION_CLOUD) +
      (target === 'create_artifact'
        ? DOCUMENT_WRITE_TYPE_NOTE(capability?.artifact?.type ?? 'freeform_professional')
        : '');
  }
  // 3.79.0 — the image decision rides the instruction the model actually acts
  // on. A negative narrows; an explicit request names the block shape.
  if (capability?.visualInclusion === 'explicit_include') return base + VISUAL_INCLUDE_CLAUSE;
  if (capability?.visualInclusion === 'explicit_exclude') return base + VISUAL_EXCLUDE_CLAUSE;
  return base;
}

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
 * 3.79.0 — the canonical ids of the Notebook documents THIS turn was built from.
 *
 * Reported live on the 3.79 visual-survey journey: the inline document blocks the
 * UI puts in the prompt carry the NAME only (`[DOCUMENT: name]`), so a model
 * asked to embed the source images wrote the NAME where a `sourceId` belongs,
 * every link failed validation, and the whole artifact write was refused. The
 * inspection of the 3.78.1 run shows why this is dangerous to leave to chance:
 * the manifest could name the two source ids while the model had never been told
 * them.
 *
 * The fix is to TELL the model the ids, next to the names it can see. The ids are
 * canonical (the same ones the manifest uses), the block shapes named here are
 * the app's own (`source_reference`, `visual_evidence`), and the executor still
 * re-resolves everything — this only supplies what the model needs to name a
 * source at all. A name the model writes anyway is resolved by the executor when
 * it matches exactly one source (otherwise refused, never guessed).
 *
 * Returns '' when there is nothing to list: an ordinary turn gains no text.
 */
export function renderNotebookSourceIdsForPrompt(sourceDocuments: unknown): string {
  const entries = notebookSourceManifestEntries(sourceDocuments);
  if (entries.length === 0) return '';
  const lines = entries.map((entry) => `- ${entry.label ?? '(unnamed source)'} — sourceId: ${entry.sourceId}`);
  return (
    '\n\nNOTEBOOK SOURCES THIS REQUEST WAS BUILT FROM (canonical ids). To cite or embed one of these, use the ' +
    'sourceId EXACTLY as written here — never the name: a `source_reference` block {sourceType:"source", ' +
    'sourceId, note?} for a text source, or a `visual_evidence` block {sourceType:"source", sourceId, caption?, ' +
    'viewLabel?} to show an image source in the document.\n' +
    lines.join('\n')
  );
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
 * message) — never history — with the instruction THIS capability needs.
 * Returns the message list unchanged when there is nothing to rewrite.
 */
export function rewriteReadOnlyDocumentInstruction<T extends { role: string; content: string }>(
  messages: T[],
  runtime: 'cloud' | 'local',
  capability: DocumentWriteCapabilityLike | null | undefined,
  /** 3.79.23 — native-capable route: the instruction names the tool, not the block. */
  nativeTools = false
): T[] {
  const instruction = documentWriteInstruction(capability, runtime, nativeTools);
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
