/**
 * A project DECISION is a project NOTE in ONE ATLAS.
 *
 * The application has no decision register and must not grow one from this
 * feature: notes are persisted, project-scoped, searchable and backed up, and
 * the live DeepSeek acceptance stored a decision as a note, retrieved it and
 * included it in a generated report. This module is the ONE conservative
 * classification used by the briefing, the evidence collector and the
 * pre-inference assistant state, so those surfaces cannot disagree about what
 * counts as a decision.
 *
 * CONSERVATIVE BY DESIGN
 *
 * A note is a DECISION NOTE only when its title begins with the documented
 * marker — `Ákvörðun:` (or `Ákvörðun -`) / `Decision:` / `Decision -` — which is
 * what the `create_note` capability instruction tells the model to write. No
 * other note is classified as a decision, and a decision note is still a SAVED
 * PROJECT NOTE: it is not a formal approval, it has no approval status, and the
 * application never invents a decider or a date. A note without the marker is
 * presented as an ordinary project note.
 *
 * Values are flattened and bounded here. Callers that put the result in
 * model-facing context must still encode it with the ONE evidence serializer;
 * this module does not emit structural tokens.
 */

export interface ProjectNoteLike {
  id?: unknown;
  projectId?: unknown;
  project_id?: unknown;
  title?: unknown;
  content?: unknown;
  plainText?: unknown;
  plain_text?: unknown;
  createdAt?: unknown;
  created_at?: unknown;
  updatedAt?: unknown;
  updated_at?: unknown;
}

/**
 * The documented decision marker. Kept deliberately narrow: a word at the very
 * start of the title followed by a colon or dash. "Decision about X" without a
 * separator is not treated as a decision, and a mention in the body never is.
 */
const DECISION_TITLE_PREFIX = /^\s*(?:ákvörðun|akvordun|decision)\s*[:\-–—]\s*/iu;

/** The note's title as a single bounded line. */
export function noteTitle(note: ProjectNoteLike, max = 200): string {
  const flat = String(note?.title ?? '').replace(/\s+/gu, ' ').trim();
  if (!flat) return '';
  return flat.length > max ? `${flat.slice(0, Math.max(0, max - 1))}…` : flat;
}

/**
 * The note's own record text, preferring `plainText` and falling back to the
 * Markdown `content`. Unknown values are ignored, never stringified.
 */
export function noteExcerpt(note: ProjectNoteLike, max = 260): string {
  const source = note?.plainText ?? note?.plain_text ?? note?.content ?? '';
  const flat = String(source ?? '').replace(/\s+/gu, ' ').trim();
  if (!flat) return '';
  return flat.length > max ? `${flat.slice(0, Math.max(0, max - 1))}…` : flat;
}

/** The canonical project id on a note, whichever case the transport used. */
export function noteProjectId(note: ProjectNoteLike): string {
  return String(note?.projectId ?? note?.project_id ?? '').trim();
}

/** True only for a note whose title carries the documented decision marker. */
export function isDecisionNote(note: ProjectNoteLike): boolean {
  return DECISION_TITLE_PREFIX.test(String(note?.title ?? ''));
}

/** The note's own material time, never the current clock. */
export function noteUpdatedAt(note: ProjectNoteLike): number | null {
  const raw = note?.updatedAt ?? note?.updated_at ?? note?.createdAt ?? note?.created_at;
  const value = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}
