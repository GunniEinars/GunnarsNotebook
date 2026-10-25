/**
 * Deterministic cross-source contradiction detection.
 *
 * Offline JARVIS synthesis is app-composed: there is no second model call, and
 * a worker only ever sees the sources it was given. A cross-document conflict is
 * therefore invisible to every individual worker — it is a SYNTHESIS-stage
 * question. This module answers that question without a model, and without
 * inferring meaning:
 *
 * A contradiction is reported ONLY when two sentences from two DIFFERENT
 * document sources are the same proposition with one side negated. After
 * lowercasing, removing punctuation and dropping stopwords and negation markers,
 * the two sentences must have exactly the SAME multiset of content tokens, and
 * exactly ONE of the two must carry a negation marker.
 *
 * That is a direct logical disagreement ("X" vs "not X"), not an opinion about
 * which source is right. Everything else — a different date, a different amount,
 * a reworded claim, a hedge, a change over time — is left UNSETTLED and is
 * reported as no established contradiction. Treating every difference between
 * two documents as a conflict would fabricate findings, which is worse than
 * saying plainly that no conflict was established.
 *
 * Both statements are returned VERBATIM with their canonical source id and
 * label, so the entry can be rendered with its evidence. No model text is
 * involved, so there is nothing here to hallucinate.
 */

import type { JarvisContradiction, JarvisSource } from './types';

/** Words that negate the proposition they sit in. */
const NEGATIONS = new Set([
  'no',
  'not',
  'never',
  'none',
  'nobody',
  'nothing',
  'without',
  'cannot',
  'isnt',
  'arent',
  'wasnt',
  'werent',
  'dont',
  'doesnt',
  'didnt',
  'wont',
  'wouldnt',
  'shouldnt',
  'couldnt',
  // Icelandic
  'ekki',
  'engan',
  'engin',
  'enginn',
  'engar',
  'engu',
  'engum',
  'engrar',
  'engri',
  'ekkert',
  'án',
  'aldrei',
  'hvorki',
]);

/**
 * Function words, copulas and articles. Removing these makes "X is Y" and
 * "X Y" the same proposition, which is what lets the negation rule see through
 * ordinary phrasing differences without stemmer guesswork.
 */
const STOPWORDS = new Set([
  // English
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'if',
  'then',
  'of',
  'to',
  'in',
  'on',
  'at',
  'by',
  'for',
  'with',
  'from',
  'as',
  'that',
  'this',
  'these',
  'those',
  'it',
  'its',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'has',
  'have',
  'had',
  'will',
  'would',
  'should',
  'can',
  'could',
  'may',
  'might',
  'must',
  'there',
  'their',
  'they',
  'we',
  'our',
  'you',
  'your',
  'he',
  'she',
  'his',
  'her',
  'them',
  'also',
  'only',
  'which',
  'who',
  'whom',
  // Icelandic
  'og',
  'eða',
  'en',
  'ef',
  'að',
  'við',
  'fyrir',
  'á',
  'í',
  'um',
  'sem',
  'er',
  'eru',
  'var',
  'voru',
  'vera',
  'verið',
  'hefur',
  'hafa',
  'hafði',
  'höfðu',
  'mun',
  'myndi',
  'skal',
  'skulu',
  'þetta',
  'þessi',
  'þessum',
  'þessar',
  'það',
  'þau',
  'þeir',
  'þær',
  'sá',
  'sú',
  'þann',
  'þá',
  'með',
  'af',
  'til',
  'frá',
  'hjá',
  'sér',
  'sig',
  'sin',
  'sitt',
  'hann',
  'hún',
  'þeirra',
  'þess',
  'einn',
  'ein',
  'eitt',
  'eins',
  'líka',
  'aðeins',
]);

const MAX_SENTENCES_PER_SOURCE = 200;
const MAX_ENTRIES = 5;
const MIN_CONTENT_TOKENS = 4;
const MAX_SUBJECT_CHARS = 160;

/** Split on sentence punctuation without breaking "12. nóvember" or "t.d.". */
export function splitSentences(text: string): string[] {
  const value = String(text ?? '').replace(/\r\n?/g, '\n');
  const out: string[] = [];
  let start = 0;
  const push = (end: number) => {
    const sentence = value.slice(start, end).replace(/\s+/g, ' ').trim();
    if (sentence) out.push(sentence);
  };
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '\n') {
      push(i);
      start = i + 1;
      continue;
    }
    if (ch !== '.' && ch !== '!' && ch !== '?') continue;
    // Consume a run of punctuation ("?!", "...").
    let end = i + 1;
    while (end < value.length && (value[end] === '.' || value[end] === '!' || value[end] === '?')) {
      end += 1;
    }
    if (end >= value.length) {
      push(value.length);
      start = value.length;
      break;
    }
    if (value[end] === '\n') {
      push(end);
      start = end + 1;
      i = end;
      continue;
    }
    if (!/\s/.test(value[end])) {
      // A dot inside a token ("C30/37.5", "18.5%") is not a boundary.
      i = end - 1;
      continue;
    }
    // Boundary only if the next non-space character starts a new sentence. A
    // date ("12. nóvember") and an abbreviation are followed by lowercase.
    let next = end;
    while (next < value.length && /\s/.test(value[next])) next += 1;
    if (next < value.length && /[\p{Lu}0-9"'«„]/u.test(value[next])) {
      push(end);
      start = end;
      i = end;
      continue;
    }
    // The dot belongs inside the sentence; continue scanning after it.
    i = end - 1;
  }
  if (start < value.length) push(value.length);
  return out;
}

export function tokenize(value: string): string[] {
  return String(value ?? '')
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

interface Proposition {
  content: string[];
  negated: boolean;
}

export function propositionOf(sentence: string): Proposition {
  const tokens = tokenize(sentence);
  const negated = tokens.some((token) => NEGATIONS.has(token));
  const content = tokens.filter((token) => !NEGATIONS.has(token) && !STOPWORDS.has(token));
  return { content, negated };
}

function sameMultiset(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

/**
 * Find validated cross-document contradictions. Pure and deterministic: the
 * same sources always produce the same entries in the same order.
 */
export function detectSourceContradictions(sources: readonly JarvisSource[]): JarvisContradiction[] {
  const documents = sources.filter(
    (source) => source.kind === 'document' && source.unread !== true && String(source.text ?? '').trim()
  );
  if (documents.length < 2) return [];

  const sentences = documents.map((source) => ({
    source,
    items: splitSentences(String(source.text ?? ''))
      .slice(0, MAX_SENTENCES_PER_SOURCE)
      .map((quote) => ({ quote, proposition: propositionOf(quote) }))
      .filter((item) => item.proposition.content.length >= MIN_CONTENT_TOKENS),
  }));

  const entries: JarvisContradiction[] = [];
  for (let i = 0; i < sentences.length; i += 1) {
    for (let j = i + 1; j < sentences.length; j += 1) {
      const left = sentences[i];
      const right = sentences[j];
      if (left.source.id === right.source.id) continue;
      for (const a of left.items) {
        for (const b of right.items) {
          if (a.proposition.negated === b.proposition.negated) continue;
          if (!sameMultiset(a.proposition.content, b.proposition.content)) continue;
          if (entries.length >= MAX_ENTRIES) return entries;
          entries.push({
            id: `c-${entries.length + 1}`,
            basis: 'negated-proposition',
            subject: a.proposition.content.join(' ').slice(0, MAX_SUBJECT_CHARS),
            a: {
              sourceId: left.source.id,
              label: left.source.label,
              quote: a.quote,
            },
            b: {
              sourceId: right.source.id,
              label: right.source.label,
              quote: b.quote,
            },
          });
        }
      }
    }
  }
  return entries;
}

/** One human-readable line per structured entry, for the legacy string list. */
export function describeContradiction(entry: JarvisContradiction): string {
  return (
    `“${entry.a.quote}” (${entry.a.label}) conflicts with ` +
    `“${entry.b.quote}” (${entry.b.label}): the same statement is asserted and negated.`
  );
}
