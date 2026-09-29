/**
 * 3.79.2 — a dependent document action may not outlive the write it depends on.
 *
 * Reported live and reproduced against the real provider (Gemini 3.1
 * Flash-Lite, the 3.79.1 visual-survey failure): the model answers a document
 * request with a BATCH — `create_artifact`, then a second action targeting "the
 * document I just created". When the create was refused, the app still executed
 * the second call; the model had no canonical id (the document never came into
 * existence), so it wrote a placeholder — three runs produced three different
 * ones:
 *
 *   edit_artifact  "[id of the created artifact]"
 *   edit_artifact  "[THE_ID_OF_THE_NEW_ARTIFACT]"
 *   publish/edit   "[INSERT_ID_FROM_PREVIOUS_STEP]"
 *
 * and the user read a second, misleading error ("No artifact matches
 * "[INSERT_ID_FROM_PREVIOUS_STEP]". Existing artifacts: …") about a document
 * that never existed, on top of the create's own refusal.
 *
 * The invariant this module enforces:
 *
 *   • a downstream operation that DEPENDS on a mutation runs only when the
 *     upstream mutation APPLIED and produced a canonical read-back id;
 *   • when it did, the application INJECTS that id — the model never has to
 *     invent or copy one (the register rule: resolve what the app can settle);
 *   • when it did not, the dependent call is skipped entirely — no second
 *     error, no candidate dump, no fabricated id in a lookup;
 *   • a reference the model wrote as a placeholder ("[id of the created
 *     artifact]", "{{newId}}", "INSERT_ID_FROM_PREVIOUS_STEP") is never
 *     resolved as if it were a title.
 *
 * Deliberately NARROW — it only fires when (a) a `create_artifact` was
 * attempted earlier in the SAME turn, and (b) the later call either names no
 * document, names the placeholder form, or names exactly the title the create
 * asked for. A call that names some other existing document is not a
 * dependency on this create and passes through untouched: over-suppression
 * drops legitimate work exactly as under-suppression executes phantom work.
 *
 * Pure: no IPC, no store, no model.
 */

import { wasApplied } from '../toolOutcome';

/** Tools whose whole meaning is "a document that already exists". */
const ARTIFACT_DEPENDENT_TOOLS: ReadonlySet<string> = new Set([
  'edit_artifact',
  'publish_artifact',
  'read_artifact',
  'extract_artifact_actions',
  'create_artifact_tasks',
]);

export interface ArtifactTurnChainState {
  /** A `create_artifact` ran earlier in this turn. */
  createAttempted: boolean;
  /** That create's result passed `wasApplied()` AND came back with a read-back id. */
  createApplied: boolean;
  /** The canonical id the applied create produced. */
  createdId?: string;
  /** The title the create asked for (present for both outcomes). */
  createTitle?: string;
}

export function newArtifactTurnChainState(): ArtifactTurnChainState {
  return { createAttempted: false, createApplied: false };
}

export type ArtifactDependencyVerdict =
  | { kind: 'pass' }
  | { kind: 'bind'; id: string; reason: string }
  | { kind: 'suppress'; reason: string };

/** The reference field an artifact call uses — same order `resolveArtifactForTool` reads. */
export function artifactReferenceOf(args: Record<string, unknown> | undefined): string {
  return String(args?.id ?? args?.targetName ?? args?.artifactName ?? '').trim();
}

/**
 * A WRAPPED well-formed artifact id — `[id:art_…]`, `(id: art_…)`, `{{art_…}}`
 * — the display's own id marker quoted back as a reference. The 3.79.2
 * adversarial review found the bare bracket heuristic treating
 * `[id:art_becfbac2]` (a real id of a DIFFERENT document) as a placeholder and
 * BINDING the call to the artifact this turn created — a wrong-target write. A
 * wrapped real id is a reference the executor can unwrap; only the ALL-CAPS
 * word-joined forms ("[THE_ID_OF_THE_NEW_ARTIFACT]") are placeholders.
 */
const WRAPPED_ARTIFACT_ID =
  /^\[?\(?\s*(?:id\s*:\s*)?(?:art_[0-9a-f-]{4,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*\)?\]?$/i;

/** The id inside a wrapped reference, or the reference unchanged. */
export function unwrapArtifactIdReference(reference: string): string {
  const ref = String(reference ?? '').trim();
  const match = /^\[?\(?\s*(?:id\s*:\s*)?(art_[0-9a-f-]{4,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*\)?\]?$/i.exec(
    ref
  );
  return match ? match[1] : ref;
}

/**
 * Is this reference a PLACEHOLDER rather than a name or an id?
 *
 * Deliberately shape-based and bilingual: the bracketed/moustached forms, the
 * "id of the created artifact" phrasing, and the INSERT/PLACEHOLDER words
 * are what models emit when they mean "the id I do not have". None of these can
 * be the title of a real document in this app — and when one is used, refusing
 * to treat it as a title is what stops the candidate-list dump.
 *
 * A wrapped WELL-FORMED id is not a placeholder (see `WRAPPED_ARTIFACT_ID`);
 * `todo`/`tbd` are deliberately NOT placeholder words — the adversarial
 * review found "TODO list for demolition" (a plausible document title)
 * suppressed as a phantom dependency, and neither word appears in any
 * captured placeholder.
 */
export function isPlaceholderArtifactReference(reference: string): boolean {
  const ref = String(reference ?? '').trim();
  if (!ref) return true;
  if (WRAPPED_ARTIFACT_ID.test(ref)) return false;
  if (/\[[^\]]{0,160}\]/.test(ref)) return true;
  if (/\{\{[^}]{0,160}\}\}/.test(ref)) return true;
  if (/<[^>]{0,160}>/.test(ref)) return true;
  // Underscores join the words of a placeholder ("INSERT_ID_FROM_PREVIOUS_STEP")
  // and are word characters, so `\binsert\b` never matched one.
  const words = ref.toLowerCase().replace(/[_-]+/g, ' ');
  if (/(?:^|\s)(?:insert|placeholder)(?:\s|$)/.test(words)) return true;
  if (/\b(?:id|uuid|reference|ref)\s+of\s+the\b/i.test(ref)) return true;
  if (/\bprevious\s+step\b|\blast\s+step\b|\bcreated\s+artifact\b|\bnew\s+artifact\b/i.test(ref)) return true;
  return false;
}

function normalise(value: string): string {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * What should happen to ONE artifact-targeted call, given what earlier calls in
 * the same turn did. Called BEFORE dispatch, in order, for every tool call.
 */
export function dependentArtifactVerdict(
  toolName: string,
  args: Record<string, unknown> | undefined,
  state: ArtifactTurnChainState
): ArtifactDependencyVerdict {
  if (!ARTIFACT_DEPENDENT_TOOLS.has(toolName)) return { kind: 'pass' };
  if (!state.createAttempted) return { kind: 'pass' };

  const ref = artifactReferenceOf(args);
  const titleMatches = !!state.createTitle && normalise(ref) === normalise(state.createTitle);
  const dependent = !ref || titleMatches || isPlaceholderArtifactReference(ref);
  if (!dependent) return { kind: 'pass' };

  if (state.createApplied && state.createdId) {
    return {
      kind: 'bind',
      id: state.createdId,
      reason: titleMatches
        ? 'the call names the document this turn created'
        : 'the call carries no usable reference; bound to the document this turn created',
    };
  }
  return {
    kind: 'suppress',
    reason: titleMatches
      ? 'the document write it depends on was not applied'
      : 'it depends on the document this turn tried to create, and that write did not apply',
  };
}

/**
 * Record a tool outcome into the turn's chain state. Only `create_artifact`
 * changes anything: a REFUSED create (or one that did not read back) leaves
 * `createApplied` false, which is what makes every dependent call above skip.
 */
export function recordArtifactChainOutcome(
  state: ArtifactTurnChainState,
  toolName: string,
  args: Record<string, unknown> | undefined,
  resultText: string,
  metadata: Record<string, unknown> | undefined
): void {
  if (toolName !== 'create_artifact') return;
  state.createAttempted = true;
  const title = String(args?.title ?? '').trim();
  state.createTitle = title || undefined;
  const applied = wasApplied(resultText, metadata);
  const id = typeof metadata?.artifactId === 'string' && metadata.artifactId.trim() ? metadata.artifactId.trim() : undefined;
  if (applied && id) {
    state.createApplied = true;
    state.createdId = id;
  } else {
    state.createApplied = false;
    state.createdId = undefined;
  }
}

/**
 * The args a BOUND call executes with: the canonical id the app holds, with the
 * model's unusable reference fields removed so nothing downstream can re-read
 * them (`id` wins in `resolveArtifactForTool`, but a leftover `targetName` in a
 * summary or a log line is still a phantom).
 */
export function boundArtifactArgs(
  args: Record<string, unknown> | undefined,
  id: string
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(args ?? {}), id };
  delete next.targetName;
  delete next.artifactName;
  return next;
}
