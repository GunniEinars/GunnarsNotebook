/**
 * Quality gate + de-duplication for Atlas-authored outbound Telegram alerts.
 *
 * ROOT CAUSE (v3.16.4): the autonomous loop let the small local model (qwen3:4b)
 * author freeform `send_telegram_message` text with NO validation. It produced
 * garbled, half-finished Icelandic ("…til a") and the loop re-sent the same junk
 * every cycle. This module makes an alert prove it is complete, understandable,
 * and not a repeat before it is allowed to reach the user's phone.
 *
 * v3.17.6 — hardened after a NEW class slipped through: grammatically-complete
 * but semantically-empty *looping word salad* ("Kallaðu á kláruðu kóða fyrir
 * aðrar breytingar til að kalla fram á kóða fyrir aðrar breytingar"). It was long
 * enough, had >5 words, and did not end on a dangling connective, so the original
 * checks passed it. Two additions close the gap:
 *   1. `hasExcessiveRepetition` — language-agnostic loop detector (a repeated
 *      3-word sequence, or very low lexical diversity). Real prose never repeats
 *      an exact trigram; garbled model output does.
 *   2. The dedup window now PERSISTS to localStorage, so an app restart no longer
 *      re-opens the spam window (the same junk had been re-sent across sessions).
 *
 * The user's directive is explicit: an unreliable alert must send NOTHING rather
 * than noise. When in doubt this gate rejects.
 */

const MIN_CHARS = 25;
const MIN_WORDS = 5;

// A repeated exact N-word sequence is the fingerprint of looping model junk.
const REPEAT_NGRAM = 3;
// Below this unique/total word ratio (for longer messages) the text is padding.
const MIN_LEXICAL_DIVERSITY = 0.5;
const DIVERSITY_MIN_WORDS = 10;

// A complete sentence ends on one of these (incl. Icelandic quotes + ellipsis + emoji handled separately).
const TERMINAL_PUNCT = /[.!?)\]"'”’…]$/u;

// If the LAST word is one of these connectives/articles AND there is no terminal
// punctuation, the message was almost certainly cut off mid-thought. This is the
// exact signature of the reported bug ("…fyrir aðrar breytingar til a").
const DANGLING_WORDS = new Set<string>([
  // Icelandic
  'og', 'að', 'til', 'á', 'í', 'með', 'fyrir', 'um', 'en', 'eða', 'sem', 'af',
  'við', 'úr', 'yfir', 'undir', 'er', 'eru', 'var', 'hefur', 'þegar', 'svo',
  // English
  'to', 'a', 'an', 'and', 'or', 'of', 'for', 'the', 'with', 'is', 'was', 'on',
  'in', 'at', 'by', 'as', 'that', 'this', 'it', 'so', 'but', 'from', 'has',
]);

export type AlertCheck = { ok: true; text: string } | { ok: false; reason: string };

/** Ends with a pictographic emoji (treated as a valid, complete terminator). */
function endsWithEmoji(s: string): boolean {
  return /\p{Extended_Pictographic}$/u.test(s);
}

/** Lowercased word tokens (Unicode letters/numbers), for language-agnostic analysis. */
function wordTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * True when the message is looping/padded rather than saying something.
 * Signals (either is enough):
 *   • the same exact 3-word sequence appears twice (e.g. "kóða fyrir aðrar …
 *     kóða fyrir aðrar") — normal prose effectively never does this;
 *   • lexical diversity (unique/total words) collapses on a long message.
 * Deliberately language-agnostic so it works on Icelandic and English alike.
 */
export function hasExcessiveRepetition(text: string): boolean {
  const words = wordTokens(text);
  if (words.length < REPEAT_NGRAM * 2) return false;

  const seen = new Set<string>();
  for (let i = 0; i + REPEAT_NGRAM <= words.length; i++) {
    const gram = words.slice(i, i + REPEAT_NGRAM).join(' ');
    if (seen.has(gram)) return true;
    seen.add(gram);
  }

  if (words.length >= DIVERSITY_MIN_WORDS) {
    const uniqueRatio = new Set(words).size / words.length;
    if (uniqueRatio < MIN_LEXICAL_DIVERSITY) return true;
  }

  return false;
}

/**
 * Validate a model-authored alert. Rejects empty, too-short, single-word, and
 * truncated/dangling messages. Returns the normalised text on success.
 */
export function validateAlertMessage(input: string): AlertCheck {
  const text = (input || '').replace(/\s+/g, ' ').trim();

  if (!text) return { ok: false, reason: 'empty message' };
  if (text.length < MIN_CHARS)
    return { ok: false, reason: `too short (<${MIN_CHARS} chars) to be a meaningful alert` };

  const words = text.split(' ').filter(Boolean);
  if (words.length < MIN_WORDS)
    return { ok: false, reason: `too few words (<${MIN_WORDS}) to state a real problem` };

  const complete = TERMINAL_PUNCT.test(text) || endsWithEmoji(text);
  const lastWord = words[words.length - 1].toLowerCase().replace(/[^\p{L}]/gu, '');
  if (!complete && DANGLING_WORDS.has(lastWord))
    return { ok: false, reason: 'message appears truncated / cut off mid-sentence' };

  if (hasExcessiveRepetition(text))
    return { ok: false, reason: 'message is repetitive / looping word-salad, not a real statement' };

  return { ok: true, text };
}

/**
 * Wrap the validated message in a deterministic, always-understandable frame so
 * the user ALWAYS knows why Atlas is messaging them (the original complaint was
 * "I don't know why this is coming to me"). Project + reason are code-composed;
 * only the detail line is model-authored.
 */
export function composeAlert(message: string, project?: string, reason?: string): string {
  const header = project?.trim() ? `⚠️ Atlas alert — ${project.trim()}` : '⚠️ Atlas alert';
  const lines = [header];
  const r = reason?.trim();
  // Avoid echoing the reason if the detail already restates it.
  if (r && !message.toLowerCase().includes(r.toLowerCase())) lines.push(r);
  lines.push(message.trim());
  return lines.join('\n\n');
}

// ── De-duplication (session-scoped, in-memory) ──────────────────────────────

const DEDUP_WINDOW_MS = 6 * 60 * 60 * 1000; // 6h — covers several loop cycles
const NEAR_DUP_THRESHOLD = 0.85; // Jaccard token overlap
const DEDUP_STORAGE_KEY = 'atlas_alert_dedup_v1';

const sentAlerts: { fp: string; tokens: Set<string>; at: number }[] = [];

// Rehydrate the window from localStorage so a relaunch does not re-open the spam
// window (the reported junk had been re-sent across days/sessions). Best-effort:
// unavailable/blocked storage (SSR, tests without jsdom) simply starts empty.
(function hydrateDedup(): void {
  try {
    const raw = globalThis.localStorage?.getItem(DEDUP_STORAGE_KEY);
    if (!raw) return;
    const now = Date.now();
    const rows = JSON.parse(raw) as { fp: string; at: number }[];
    for (const r of rows) {
      if (r && typeof r.fp === 'string' && typeof r.at === 'number' && now - r.at <= DEDUP_WINDOW_MS) {
        sentAlerts.push({ fp: r.fp, tokens: tokenize(r.fp), at: r.at });
      }
    }
  } catch {
    /* non-critical */
  }
})();

function persistDedup(): void {
  try {
    const rows = sentAlerts.map(({ fp, at }) => ({ fp, at }));
    globalThis.localStorage?.setItem(DEDUP_STORAGE_KEY, JSON.stringify(rows));
  } catch {
    /* non-critical */
  }
}

function fingerprint(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function tokenize(fp: string): Set<string> {
  return new Set(fp.split(' ').filter(Boolean));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

function prune(now: number): void {
  while (sentAlerts.length && now - sentAlerts[0].at > DEDUP_WINDOW_MS) sentAlerts.shift();
}

/** True if an identical or near-identical alert was sent within the dedup window. */
export function isDuplicateAlert(text: string): boolean {
  const now = Date.now();
  prune(now);
  const fp = fingerprint(text);
  const tokens = tokenize(fp);
  return sentAlerts.some((a) => a.fp === fp || jaccard(a.tokens, tokens) >= NEAR_DUP_THRESHOLD);
}

/** Record a successfully sent alert so future repeats are suppressed. */
export function rememberAlert(text: string): void {
  const fp = fingerprint(text);
  prune(Date.now());
  sentAlerts.push({ fp, tokens: tokenize(fp), at: Date.now() });
  persistDedup();
}

/** Test-only: clear the dedup window. */
export function __resetAlertDedup(): void {
  sentAlerts.length = 0;
  persistDedup();
}
