/**
 * FRESHNESS — one deterministic answer to "may I answer from what is recorded?"
 *
 * WHY THIS EXISTS
 *
 * Wherever the recorded state met `Date.now()`, the comparison was written out
 * by hand: the watchers each had their own "is a poll due" arithmetic, the
 * calendar sense had another, `reviewNow` had none at all (it always refreshed,
 * which is safe but blind to whether it needed to), and nothing anywhere could
 * answer "is my picture of the mailbox current enough to say that nothing
 * arrived?". A model asked that question with a stale picture answers
 * confidently and wrongly — and "I checked and there is nothing new" is exactly
 * the sentence a PM acts on.
 *
 * So the decision is CODE, not a prompt, and it is made from recorded facts
 * rather than a vibe:
 *
 *   • when the provider was last ASKED (`lastInboxAttemptAt`);
 *   • whether it ANSWERED (`lastInboxOk` / `lastInboxReason`);
 *   • how far the COVERAGE boundary reaches (`lastInboxSyncAt`, the cursor);
 *   • how long ago that was.
 *
 * The cursor is deliberately NOT treated as a clock. It is a coverage boundary:
 * while a backlog is being paged it stays put for hours, so `now - cursor` says
 * nothing about freshness. That is why `lastInboxAttemptAt` exists as a separate
 * fact, and why every rule below reads the attempt first.
 *
 * THREE INTENTS, THREE RULES
 *
 *   explicit   "check my email now" / "refresh Outlook"
 *              → ALWAYS read the provider. The user asked for a sense to be used;
 *                serving them the cache would be answering a different question.
 *
 *   whats-new  "what's new?" / "anything since we spoke?"
 *              → the record may answer, but only if the last read SUCCEEDED and
 *                is within `INTERACTIVE_FRESHNESS_TTL_MS`.
 *
 *   since      "did anything arrive since 11:00?"
 *              → the record may answer only if it COVERS the requested point:
 *                the read succeeded, is within the TTL, AND the coverage boundary
 *                reaches back to (or past) the point asked about. A cursor that
 *                starts after 11:00 cannot be used to say what arrived AT 11:00.
 *
 * FAILURES ARE ANSWERS TOO
 *
 * A failed read never licenses "nothing new". `verdict.covered` is false and
 * `verdict.reason` says which fact is missing, so the caller states the truth —
 * "I could not read Outlook (last successful read 40 min ago)" — instead of a
 * confident emptiness. That asymmetry mirrors `wasApplied()`: the safe direction
 * is to admit ignorance, never to assert a negative from missing data.
 */

import type { CommunicationSyncState } from './sync';

export type FreshnessDomain = 'mail' | 'calendar';

export type FreshnessIntent =
  /** The user asked for the sense to be exercised right now. */
  | 'explicit'
  /** "What is new?" — answered from the record when it is fresh enough. */
  | 'whats-new'
  /** "Did anything arrive since X?" — needs coverage reaching X. */
  | 'since';

/**
 * How long a successful provider read stays good enough to answer an
 * interactive question from the record.
 *
 * FIVE MINUTES, and it is a judgement about the product rather than a
 * measurement: it is short enough that "nothing new" is a claim worth making
 * (a PM who checked two minutes ago gets an instant answer) and long enough that
 * a burst of follow-up questions does not re-read Outlook for each one. It is
 * ONE constant, here, because a second copy is how two surfaces start
 * disagreeing about whether the mail is current.
 */
export const INTERACTIVE_FRESHNESS_TTL_MS = 5 * 60 * 1000;

/** The recorded facts for one domain. */
export interface FreshnessFact {
  /** When the provider was last ASKED. */
  attemptAt: number;
  /** Did it answer? */
  ok: boolean;
  /** Why not, when it did not. */
  reason: string;
  /** The coverage boundary — how far back the INCORPORATED record is complete. */
  syncAt: number;
}

export interface FreshnessVerdict {
  /** The provider must be read before an answer may be given. */
  refresh: boolean;
  /**
   * After any refresh, may the record support the answer at all? False means
   * the caller must state the failure, never a negative.
   */
  covered: boolean;
  /** A short, deterministic sentence for the model — no theatre, no hedging. */
  reason: string;
}

/** Pull the recorded facts for one domain out of the sync state. */
export function freshnessFact(state: CommunicationSyncState, domain: FreshnessDomain): FreshnessFact {
  return domain === 'mail'
    ? {
        attemptAt: Number(state.lastInboxAttemptAt) || 0,
        ok: state.lastInboxOk === true,
        reason: String(state.lastInboxReason ?? ''),
        syncAt: Number(state.lastInboxSyncAt) || 0,
      }
    : {
        attemptAt: Number(state.lastCalendarAttemptAt) || 0,
        ok: state.lastCalendarOk === true,
        reason: String(state.lastCalendarReason ?? ''),
        syncAt: Number(state.lastCalendarSyncAt) || 0,
      };
}

function minutesAgo(at: number, now: number): string {
  const ms = Math.max(0, now - at);
  const minutes = Math.round(ms / 60_000);
  if (minutes <= 0) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return `${hours} h ago`;
}

/**
 * The decision.
 *
 * Pure, so it is testable without a clock, an adapter or a provider — which is
 * what lets the guard suite replay the exact sequences that used to produce a
 * confident "nothing new" from a failed read.
 */
export function decideFreshness(input: {
  domain: FreshnessDomain;
  intent: FreshnessIntent;
  fact: FreshnessFact;
  now: number;
  /** Required for `intent === 'since'`: the point the question is about. */
  sinceMs?: number;
}): FreshnessVerdict {
  const { domain, intent, fact, now } = input;
  const label = domain === 'mail' ? 'the mailbox' : 'the calendar';

  // 1. An explicit request always reads. No exceptions, no caching: the user is
  //    the authority on whether they want a fresh sense used.
  if (intent === 'explicit') {
    return { refresh: true, covered: true, reason: `you asked to check ${label} now` };
  }

  // 2. Nothing has ever been read. There is no record to answer from, and a
  //    refresh is the only way to get one.
  if (fact.attemptAt === 0) {
    return {
      refresh: true,
      covered: false,
      reason: `${label} has not been read yet`,
    };
  }

  // 3. The last attempt FAILED. The record may still be useful, but it cannot
  //    support the answer, and it certainly cannot support a negative.
  if (!fact.ok) {
    return {
      refresh: true,
      covered: false,
      reason: `the last read of ${label} failed ${minutesAgo(fact.attemptAt, now)}${
        fact.reason ? ` (${fact.reason})` : ''
      }`,
    };
  }

  const age = now - fact.attemptAt;
  const fresh = age <= INTERACTIVE_FRESHNESS_TTL_MS;

  // 4. The question is about a POINT IN TIME. Coverage has to reach it.
  if (intent === 'since') {
    const sinceMs = Number(input.sinceMs) || 0;
    if (sinceMs > 0 && fact.syncAt < sinceMs) {
      return {
        refresh: true,
        covered: false,
        reason: `the record of ${label} only reaches back to ${minutesAgo(fact.syncAt, now)}`,
      };
    }
    if (!fresh) {
      return {
        refresh: true,
        covered: true,
        reason: `${label} was last read ${minutesAgo(fact.attemptAt, now)}, which is too old for a question about a specific time`,
      };
    }
    return { refresh: false, covered: true, reason: `${label} was read ${minutesAgo(fact.attemptAt, now)}` };
  }

  // 5. "What is new?" — the record answers when the last read is recent.
  if (fresh) {
    return { refresh: false, covered: true, reason: `${label} was read ${minutesAgo(fact.attemptAt, now)}` };
  }
  return {
    refresh: true,
    covered: true,
    reason: `${label} was last read ${minutesAgo(fact.attemptAt, now)} — older than the ${Math.round(
      INTERACTIVE_FRESHNESS_TTL_MS / 60_000,
    )}-minute freshness window`,
  };
}

/**
 * The honest one-line status of a domain, for a prompt tail or a UI note.
 *
 * NEVER returns "up to date" for a failed or absent read: the three states are
 * distinct and the wording says which one it is.
 */
export function describeFreshness(state: CommunicationSyncState, domain: FreshnessDomain, now: number): string {
  const fact = freshnessFact(state, domain);
  const label = domain === 'mail' ? 'Mailbox' : 'Calendar';
  if (fact.attemptAt === 0) return `${label}: never read yet.`;
  if (!fact.ok) {
    return `${label}: the last read attempt failed ${minutesAgo(fact.attemptAt, now)}${
      fact.reason ? ` (${fact.reason})` : ''
    }.`;
  }
  const stale = now - fact.attemptAt > INTERACTIVE_FRESHNESS_TTL_MS ? ' — may be out of date' : '';
  return `${label}: last read ${minutesAgo(fact.attemptAt, now)}${stale}.`;
}

/**
 * Classify a user's message into a freshness intent.
 *
 * Deterministic, and deliberately conservative in BOTH directions:
 *
 *   • `explicit` needs a reading VERB **and** a mail/calendar NOUN. Either alone
 *     is not an instruction: "hvað sagði tölvupósturinn?" names the mailbox but
 *     asks about a message, and "kannaðu stöðuna" is an imperative about
 *     something else entirely. Getting this wrong the permissive way costs a
 *     pointless provider read; getting it wrong the other way tells a user who
 *     asked for a fresh read that nothing has arrived.
 *   • `since` needs a time expression, because it is the only intent whose rule
 *     depends on coverage rather than recency.
 *
 * Icelandic and English, with the documented boundary rule: `\b` is ASCII-only
 * in JS, so `\b` before `póst` or `frá` never fires. `(?<![\p{L}])` is used
 * instead (`detectRAGQuery`'s and `inboxWatcher`'s lesson).
 */
const READ_VERBS =
  /(?<![\p{L}])(sæktu|sækja|sækir|kanna|kannaðu|kannar|athuga|athugaðu|athugar|les|lestu|lesa|endurhlaða|endurhlaðaðu|framkvæmdu|skráðu|skrá|sýndu|refresh|check|read|sync|pull|fetch|load)/iu;
const MAIL_OR_CALENDAR_NOUN =
  /(?<![\p{L}])(póst|pósts|póstur|póstinn|póstinum|pósthólf|pósthólfið|pósthólfsins|tölvupóst|tölvupósts|tölvupóstur|tölvupóstinn|tölvupóstinum|tölvupóstsins|innhólf|innhólfið|email|emails|mail|inbox|outlook|dagatal|dagatalið|dagatals|calendar|fundir|fundi)/iu;

export function classifyFreshnessIntent(message: string): FreshnessIntent {
  const text = String(message ?? '').toLowerCase();
  if (!text.trim()) return 'whats-new';

  // The imperative about the SENSES. Both halves required.
  if (READ_VERBS.test(text) && MAIL_OR_CALENDAR_NOUN.test(text)) return 'explicit';

  // "since 11:00" / "fr\u00e1 kl. 11" — a clock time, or "since <date>".
  if (/(?<![\p{L}])(síðan|eftir|frá)\s+(kl\.?\s*)?\d{1,2}([:.]\d{2})?/iu.test(text)) return 'since';
  if (/(?<![\p{L}])(since|after)\s+\d/iu.test(text)) return 'since';

  return 'whats-new';
}
