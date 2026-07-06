/**
 * Quality gate + de-duplication for Atlas-authored outbound Telegram alerts.
 *
 * ROOT CAUSE (v3.16.4): the autonomous loop let the small local model (qwen3:4b)
 * author freeform `send_telegram_message` text with NO validation. It produced
 * garbled, half-finished Icelandic ("…til a") and the loop re-sent the same junk
 * every cycle. This module makes an alert prove it is complete, understandable,
 * and not a repeat before it is allowed to reach the user's phone.
 *
 * Pure/stateless validation (`validateAlertMessage`, `composeAlert`) + a small
 * in-memory dedup window (`isDuplicateAlert`/`rememberAlert`) scoped to the
 * renderer session. No persistence needed — the goal is to stop the model
 * spamming identical alerts within a short window.
 */

const MIN_CHARS = 25;
const MIN_WORDS = 5;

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
const sentAlerts: { fp: string; tokens: Set<string>; at: number }[] = [];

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
  sentAlerts.push({ fp, tokens: tokenize(fp), at: Date.now() });
}

/** Test-only: clear the dedup window. */
export function __resetAlertDedup(): void {
  sentAlerts.length = 0;
}
