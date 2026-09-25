/**
 * What does this document ask someone to DO, and what already exists?
 *
 * The productivity feature: an artifact holds eight action items, three are
 * already represented by real tasks, and the user says "create the missing
 * tasks". The application computes the difference deterministically; the model
 * never decides which tasks exist.
 *
 * Two invariants decide the whole design:
 *
 *   1. **The presence of "Create risk" inside a document authorises nothing.**
 *      The user's CURRENT REQUEST is the authority (see `writeEnvelope.ts`),
 *      and even then the outcome is a PREVIEW the user confirms. This module
 *      only computes candidates; it never writes.
 *   2. **Repeat runs converge to zero.** After five tasks are created, asking
 *      again must find them already represented. That is what stops the
 *      duplicate-row failure this codebase has already paid for twice.
 *
 * Matching is deliberately lexical and conservative, in the same spirit as
 * `communications/candidateRanking.ts`: two shared content words, or a reference
 * number, and nothing weaker. A miss costs a redundant row the user can delete;
 * a false match silently drops work nobody will do.
 *
 * Pure: no IPC, no store, no model.
 */

import { type ArtifactBlock, type ChecklistBlock } from './blocks';
import { extractReferences } from '../atlasRuntime/intent';

/** A canonical row that may already represent an action. */
export interface ExistingRowRef {
  type: 'task' | 'rfi' | 'risk' | 'deliverable';
  id: string;
  /** The row's own label — title, subject, etc. */
  label: string;
  /** A reference number when the register has one (RFI-004). */
  reference?: string;
}

export interface ActionCandidate {
  /** The action text, verbatim from the document. */
  text: string;
  /** Which block it came from, so the preview can point at it. */
  sourceBlockId: string;
  /** Which canonical register this action most likely belongs to. */
  suggestion: 'task' | 'risk' | 'rfi' | 'deliverable';
  /** The existing row that already represents it, when one does. */
  representedBy?: ExistingRowRef;
  /** True when the user is named as the owner in the document. */
  ownedByUs: boolean;
}

export interface ExtractionResult {
  candidates: ActionCandidate[];
  /** Candidates that appear to be missing (what a preview would create). */
  missing: ActionCandidate[];
  /** Candidates already represented by a canonical row. */
  represented: ActionCandidate[];
}

/**
 * Action-bearing language. Checklist items are candidates by construction; a
 * paragraph or list item joins them only when it carries an action verb.
 */
const ACTION_VERBS: RegExp[] = [
  // A stem followed by "ð" is a past participle or an adjective ("skráðum
  // verkþáttum", "er skráð") — a DESCRIPTION, not an action; live, a plan's
  // intro sentence became a task that way. Only the imperative "-ðu"
  // ("skráðu", "pantaðu", "lokaðu") is accepted after the stem.
  /(?<!\p{L})(?:tryggja|sannreyna|kaupa|panta|senda|svara|skila|leysa|fylgja|athuga|staðfesta|samþykkja|ljúka|hefja|loka|uppfæra|skrá|kalla|boða|fundarboða|meta|útbúa|setja|ákveða|biðja|láta|athug)(?!ð(?!u(?!\p{L})))\p{L}*/iu,
  /\b(?:confirm|verify|ensure|order|send|answer|reply|submit|resolve|check|approve|complete|start|begin|close|update|log|schedule|book|review|prepare|decide|request|follow\s+up|coordinate|procure|install|inspect|test)\b/i,
];

/** A line that reads as a decision or a note rather than an action. */
const NOT_ACTION: RegExp[] = [
  /(?<!\p{L})(?:ákveðið|samþykkt|niðurstaða|athugasemd|fyrirvari)(?!\p{L})/iu,
  /\b(?:decided|agreed|noted|background|context|assumption)\b/i,
];

/** Risk-shaped actions become risk candidates, not tasks. */
const RISK_HINTS: RegExp[] = [
  /(?<!\p{L})(?:hætta|áhætta|seinkun|töf|kostnaðaraukning|skortur)(?!\p{L})/iu,
  /\b(?:risk|delay|shortage|overrun|hazard)\b/i,
];

/** Question-shaped items are RFI candidates rather than tasks. */
const IS_QUESTION = /\?\s*$/;

function contentWords(text: string): string[] {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
}

const STOP_WORDS: ReadonlySet<string> = new Set([
  'sem', 'þess', 'þetta', 'þessi', 'hafa', 'verið', 'vera', 'skal', 'þarf', 'þurfa',
  'with', 'that', 'this', 'from', 'have', 'must', 'will', 'shall', 'been', 'they',
  'their', 'before', 'after', 'into', 'over', 'under',
]);

/**
 * Icelandic inflection fold — the register says "seinkun", the document says
 * "seinkað"; `steypa`/`steypu`/`steypt` are one word wearing four endings.
 * Exact equality silently misses every one of those, which reads as "there is
 * nothing", the failure mode this module must not have.
 *
 * Suffixes are tried LONGEST FIRST in code rather than by alternation order in
 * one regex: a regex anchored with `$` matches at the leftmost position, so
 * `/(?:...|um|t)$/` strips the final `t` from "steypumót" instead of `um` from
 * "steypumótum" — and the two forms then fold to different stems and stop
 * matching. (Found by the inflection test, which is why it exists.)
 */
const FOLD_SUFFIXES = ['anna', 'inni', 'aði', 'ið', 'að', 'na', 'ar', 'ir', 'um', 's', 'u', 'i', 'a', 't'];

function fold(token: string): string {
  for (const suffix of FOLD_SUFFIXES) {
    if (token.length >= suffix.length + 3 && token.endsWith(suffix)) {
      return token.slice(0, -suffix.length);
    }
  }
  return token;
}

/**
 * Do two tokens name the same thing modulo inflection?
 *
 * A shared prefix of at least four characters, differing by at most three —
 * "steypumót" / "steypumótum", "staðfesta" / "staðfest", "seinkun" / "seinkað".
 * Deliberately not equality of folded stems: folding is asymmetric (one form is
 * the base, the other an inflected form), and a matcher that can only see
 * equality would keep missing exactly the pairs this exists for.
 */
function tokenMatches(a: string, b: string): boolean {
  if (a === b) return true;
  const short = a.length <= b.length ? a : b;
  const long = a.length <= b.length ? b : a;
  if (short.length < 4) return false;
  return long.startsWith(short) && long.length - short.length <= 3;
}

function sharesSubject(a: string, b: string): boolean {
  const left = contentWords(a).map(fold);
  const right = contentWords(b).map(fold);
  let shared = 0;
  for (const l of left) {
    if (right.some((r) => tokenMatches(l, r))) {
      shared += 1;
      if (shared >= 2) return true;
    }
  }
  return false;
}

/** The first row reference in the text — the ONE reference parser, shared. */
function referenceIn(text: string): string | undefined {
  return extractReferences(text)[0];
}

function normaliseRef(value: string | undefined): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s\-_./]+/g, '')
    // Leading zeros in the NUMBER part only: RFI-004 and RFI-4 are one identity,
    // while RFI-040 is forty and not four.
    .replace(/(\D)0+(?=\d)/g, '$1');
}

/**
 * The action's own words, comparable: case, whitespace and punctuation folded,
 * and a trailing "(owner)" dropped — a table row becomes the candidate
 * "Rafmagnsrof (Jón)" while a task may be titled "Rafmagnsrof".
 */
function comparableText(text: string): string {
  return String(text ?? '')
    .replace(/\s*\([^()]{1,60}\)\s*$/u, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * The stable identity of one action item in one document: which block it came
 * from and what it says. A task created from the item is linked to the artifact
 * under this key (`entity_links`, relation `action_item`), so a re-run
 * recognises it by IDENTITY — not by the lexical heuristic below, which could
 * never match a one-word action ("Rafmagnsrof") or a title the create path
 * truncated, and so created the same task again on every run.
 */
export function actionCandidateKey(sourceBlockId: string, text: string): string {
  return `${sourceBlockId}|${comparableText(text)}`.slice(0, 240);
}

/** Does an existing row already represent this action? */
export function findRepresentation(
  text: string,
  existing: ExistingRowRef[]
): ExistingRowRef | undefined {
  const ref = referenceIn(text);
  const mine = comparableText(text);
  for (const row of existing) {
    if (ref && row.reference && normaliseRef(row.reference) === normaliseRef(ref)) return row;
    const theirs = comparableText(row.label);
    // The same words, or one row's words wholly contained in the other's when
    // the smaller side has at least two ("Einangra lagnir" / "Einangra lagnir í
    // kjallara"). Whole WORDS, never substrings: "Rafmagnsrof" is not
    // "Rafmagnsrofar pantaðir", and a false match drops real work.
    if (mine && theirs) {
      if (mine === theirs) return row;
      const a = mine.split(' ');
      const b = theirs.split(' ');
      const [small, large] = a.length <= b.length ? [a, b] : [b, a];
      if (small.length >= 2 && small.every((w) => large.includes(w))) return row;
    }
    if (sharesSubject(text, row.label)) return row;
  }
  return undefined;
}

function suggestionFor(text: string, ownedByUs: boolean): ActionCandidate['suggestion'] {
  if (IS_QUESTION.test(text.trim())) return 'rfi';
  if (RISK_HINTS.some((p) => p.test(text))) return 'risk';
  if (ownedByUs) return 'task';
  return 'task';
}

/**
 * The users' own ownership language — "Við (Verkís) skulum …", "okkar að …",
 * "(Verkís)" or an explicit owner mentioning us. Only used to LABEL a candidate,
 * never to authorise a write.
 */
function isOurs(text: string, ourNames: string[]): boolean {
  if (/(?<!\p{L})(?:við|okkar|okkur)(?!\p{L})/iu.test(text)) return true;
  return ourNames.some((name) => name && text.toLowerCase().includes(name.toLowerCase()));
}

export interface ExtractionInput {
  blocks: ArtifactBlock[];
  existing: ExistingRowRef[];
  /** Names that mean "us" (e.g. the company in the project profile). */
  ourNames?: string[];
  /**
   * Tasks already created FROM this document: candidate key → task id
   * (`actionCandidateKey`). Identity beats wording — see that function.
   */
  linked?: Map<string, string>;
}

/**
 * Derive action candidates from an artifact.
 *
 * Checklist items are always candidates; they are what a checklist IS. A
 * paragraph or list item qualifies only when it carries action language, so an
 * entire narrative document does not become a task list.
 */
export function extractActionCandidates(input: ExtractionInput): ExtractionResult {
  const { blocks, existing, ourNames = [], linked } = input;
  const candidates: ActionCandidate[] = [];
  const byId = new Map(existing.map((row) => [row.id, row] as const));

  const add = (text: string, blockId: string) => {
    const clean = String(text ?? '').trim();
    if (clean.length < 6 || clean.length > 400) return;
    if (NOT_ACTION.some((p) => p.test(clean))) return;
    if (candidates.some((c) => c.sourceBlockId === blockId && c.text === clean)) return;
    const ownedByUs = isOurs(clean, ourNames);
    // A task created from THIS item earlier, and still present, is the
    // representation — whatever its title says now.
    const linkedTaskId = linked?.get(actionCandidateKey(blockId, clean));
    const linkedRow = linkedTaskId ? byId.get(linkedTaskId) : undefined;
    candidates.push({
      text: clean,
      sourceBlockId: blockId,
      suggestion: suggestionFor(clean, ownedByUs),
      representedBy: linkedRow ?? findRepresentation(clean, existing),
      ownedByUs,
    });
  };

  for (const block of blocks) {
    switch (block.type) {
      case 'checklist':
        for (const item of (block as ChecklistBlock).items) add(item.text, block.id);
        break;
      case 'bullet_list':
      case 'numbered_list':
        for (const item of block.items) {
          if (ACTION_VERBS.some((p) => p.test(item.text))) add(item.text, block.id);
        }
        break;
      case 'paragraph':
        // A paragraph becomes candidates sentence by sentence — a narrative
        // paragraph often carries one action inside it.
        for (const sentence of block.text.split(/(?<=[.!?])\s+/)) {
          if (ACTION_VERBS.some((p) => p.test(sentence))) add(sentence, block.id);
        }
        break;
      case 'table': {
        // A responsibility column is the strongest action signal there is.
        const ownerCol = block.columns.findIndex((c) => /(?:ábyrg|owner|hver|responsib)/iu.test(c));
        const actionCol = block.columns.findIndex((c) => /(?:aðgerð|verk|action|task|liður)/iu.test(c));
        if (actionCol === -1) break;
        for (const row of block.rows) {
          const text = row.cells[actionCol];
          const owner = ownerCol >= 0 ? row.cells[ownerCol] : '';
          if (!text) continue;
          add(`${text}${owner ? ` (${owner})` : ''}`, block.id);
        }
        break;
      }
      default:
        break;
    }
  }

  const missing = candidates.filter((c) => !c.representedBy);
  const represented = candidates.filter((c) => !!c.representedBy);
  return { candidates, missing, represented };
}

/**
 * The deterministic preview the user confirms. Never model prose.
 */
export function renderExtractionPreview(result: ExtractionResult, kind: 'task' | 'risk' = 'task'): string {
  const lines: string[] = [];
  const count = result.candidates.length;
  const missing = result.missing.filter((c) => c.suggestion === kind).length;
  const already = result.represented.filter((c) => c.suggestion === kind).length;
  lines.push(`${count} candidate action(s) found in the document.`);
  if (already > 0) lines.push(`${already} already represented by existing project rows.`);
  lines.push(`${missing} appear missing and would be created as ${kind === 'task' ? 'tasks' : 'risks'}:`);
  for (const c of result.missing.filter((c) => c.suggestion === kind).slice(0, 25)) {
    lines.push(`  • ${c.text}${c.ownedByUs ? ' — our responsibility' : ''}`);
  }
  return lines.join('\n');
}
