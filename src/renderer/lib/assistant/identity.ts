/**
 * WHO IS THIS? — deterministic person identity resolution over the canonical
 * contact record plus the sender identities the app has actually observed.
 *
 * WHY IT EXISTS
 *
 * "Harpa Steinunn sendi mér email …" names a person, and the assistant must
 * answer which real person that is before it can search anything intelligently:
 * a contact that already corresponds on one project is a strong project signal,
 * and an exact email address is the strongest one. The live failure that
 * motivated this release could not resolve its sender at all — there was no
 * contact row, and the search never learned who the mailbox knew.
 *
 * (Examples here are synthetic: a fictional name and address. The live
 * mailbox's actual identity does not belong in tracked source.)
 *
 * WHAT IT WILL NOT DO
 *
 * It never INVENTS an email address. Every email it returns comes from a
 * contact record or from a message the app has already read. A name match that
 * is ambiguous stays ambiguous and is surfaced with the distinguishing detail a
 * PM needs ("two people called Harpa — which one?"), because guessing an
 * identity is how a search silently returns another person's correspondence.
 *
 * MATCHING RULES, IN ORDER (each one is the conservative one):
 *
 *   1. An email in the query must match a contact email or an observed sender
 *      email EXACTLY (case-insensitive) — the canonical identity.
 *   2. The full name, compared with the Icelandic definite-article fold so
 *      "Harpa Steinunn" finds "Harpa Steinunn Jónsdóttir" without
 *      accent-stripping, and every query token must match a name token.
 *   3. Falls back to observed senders when no contact matches.
 *
 * Two candidates always produce `ambiguous`, never the first hit. One candidate
 * is `resolved`. Nothing found is `unknown` — and unknown is a legitimate
 * answer: Atlas can still search and reason from the message text (Part I of
 * the release), it just must not claim to know who sent it.
 */

import { foldDefiniteWord } from '../projectTextMatch';

/**
 * The fold that makes Icelandic definite forms comparable.
 *
 * ONE implementation, imported — `projectTextMatch.foldDefiniteWord`. "húsið"
 * and "hús" are one word wearing the definite article (a suffix in Icelandic,
 * not a separate word), and a PM types both: the project's canonical name is
 * "Menningarhús í Skagafirði" while Gunnar says "m-húsið". Accents are NEVER
 * stripped ("Jón" and "jon" are different people until proven otherwise, the
 * `teamRollup` rule), so only the article is removed.
 *
 * Re-exported under the identity layer's own name so the tests and this module
 * read naturally — the rule itself lives in one place.
 */
export const foldDefinite = foldDefiniteWord;

/** Case-insensitive comparison tokens; punctuation collapsed, never accents. */
export function nameTokens(text: string): string[] {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s\-_.,;:!?()[\]{}/\\"'|@<>]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;

/** The first email-looking token in a query, if any. */
export function emailInQuery(query: string): string | null {
  const match = EMAIL_RE.exec(String(query ?? ''));
  return match ? match[0].toLowerCase() : null;
}

export interface ContactLike {
  id: string;
  name: string;
  email: string;
  company?: string;
  isInternal?: boolean;
  /** Canonical project links, parsed by the caller from the contact's JSON. */
  projectIds: string[];
}

export interface ObservedSenderLike {
  name: string;
  email: string;
  /** Projects the sender's messages are already filed under. */
  projectIds: string[];
  /** How many messages this identity was observed in — used to pick the best. */
  count?: number;
}

export interface ResolvedPerson {
  /** Present only when a canonical contact matched. */
  contactId?: string;
  name: string;
  email: string;
  company?: string;
  isInternal?: boolean;
  projectIds: string[];
  /** Why this person — inspectable, never model prose. */
  evidence: string;
  source: 'contact' | 'observed';
}

export type PersonIdentityResult =
  | { state: 'resolved'; person: ResolvedPerson; alternates: ResolvedPerson[] }
  | { state: 'ambiguous'; query: string; candidates: ResolvedPerson[] }
  | { state: 'unknown'; query: string };

function fromContact(contact: ContactLike, evidence: string): ResolvedPerson {
  return {
    contactId: contact.id,
    name: contact.name,
    email: contact.email,
    company: contact.company,
    isInternal: contact.isInternal,
    projectIds: [...contact.projectIds],
    evidence,
    source: 'contact',
  };
}

function fromObserved(sender: ObservedSenderLike, evidence: string): ResolvedPerson {
  return {
    name: sender.name,
    email: sender.email,
    projectIds: [...sender.projectIds],
    evidence,
    source: 'observed',
  };
}

/** Do all `queryTokens` appear among `name`'s tokens, with the article folded? */
function tokensContained(queryTokens: string[], name: string): boolean {
  if (queryTokens.length === 0) return false;
  const nameParts = nameTokens(name).map(foldDefinite);
  return queryTokens.every((q) => nameParts.includes(foldDefinite(q)));
}

/**
 * Do two written names plausibly denote the SAME person?
 *
 * Token equality (with the article folded), in EITHER direction — "Harpa"
 * against "Harpa Steinunn Jónsdóttir" holds; "Anna" against "Jóhanna"
 * does not. This is the rule the waiting-loop resolution uses, because the
 * substring version it replaced (`"jóhanna".includes("anna")`) closes a live
 * obligation when a stranger with a longer name replies.
 */
export function personNamesLikelySame(a: string, b: string): boolean {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (ta.length === 0 || tb.length === 0) return false;
  const fa = ta.map(foldDefinite);
  const fb = tb.map(foldDefinite);
  return fa.every((t) => fb.includes(t)) || fb.every((t) => fa.includes(t));
}

function dedupeByIdentity(people: ResolvedPerson[]): ResolvedPerson[] {
  const seen = new Set<string>();
  const out: ResolvedPerson[] = [];
  for (const p of people) {
    const key = (p.email || p.name).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

/**
 * Resolve a person from a name or email the user (or a message) wrote.
 *
 * Pure and synchronous: the caller supplies the contact list and the observed
 * senders so this decision is unit-testable without a backend.
 */
export function resolvePersonIdentity(
  query: string,
  contacts: ContactLike[],
  observed: ObservedSenderLike[] = [],
): PersonIdentityResult {
  const raw = String(query ?? '').trim();
  if (!raw) return { state: 'unknown', query: raw };

  // ── 1. An exact email wins outright: it IS the identity, not a resemblance ──
  const email = emailInQuery(raw);
  if (email) {
    const byContactEmail = contacts.filter((c) => c.email.trim().toLowerCase() === email);
    if (byContactEmail.length === 1) {
      return {
        state: 'resolved',
        person: fromContact(byContactEmail[0], `email ${email} matches the contact record`),
        alternates: [],
      };
    }
    if (byContactEmail.length > 1) {
      return {
        state: 'ambiguous',
        query: raw,
        candidates: dedupeByIdentity(
          byContactEmail.map((c) => fromContact(c, `email ${email} matches several contact records`)),
        ),
      };
    }
    const byObserved = observed.filter((o) => o.email.trim().toLowerCase() === email);
    if (byObserved.length >= 1) {
      const best = [...byObserved].sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0];
      return {
        state: 'resolved',
        person: fromObserved(best, `email ${email} was observed as a sender`),
        alternates: [],
      };
    }
    // An email that matches nothing known is still a safe SEARCH key, but it is
    // not an identity: no contact record supports it.
    return { state: 'unknown', query: raw };
  }

  // ── 2. The name, against canonical contacts first ──────────────────────────
  const tokens = nameTokens(raw);
  if (tokens.length === 0) return { state: 'unknown', query: raw };
  const foldedName = nameTokens(raw).map(foldDefinite).join(' ');

  const exactContacts = contacts.filter((c) => nameTokens(c.name).map(foldDefinite).join(' ') === foldedName);
  const containmentContacts = contacts.filter(
    (c) => !exactContacts.includes(c) && tokensContained(tokens, c.name),
  );

  const contactMatches = dedupeByIdentity([
    ...exactContacts.map((c) => fromContact(c, `"${c.name}" matches the contact record exactly`)),
    ...containmentContacts.map((c) => fromContact(c, `"${raw}" appears in the contact "${c.name}"`)),
  ]);

  if (contactMatches.length === 1) {
    return { state: 'resolved', person: contactMatches[0], alternates: [] };
  }
  if (contactMatches.length > 1) {
    // Exact matches above containment: two contacts whose full name matches is
    // still ambiguous, but a single exact match must never be diluted by a
    // weaker containment hit elsewhere.
    if (exactContacts.length === 1) {
      return {
        state: 'resolved',
        person: fromContact(exactContacts[0], `"${exactContacts[0].name}" matches the contact record exactly`),
        alternates: contactMatches.filter((p) => p.contactId !== exactContacts[0].id),
      };
    }
    return { state: 'ambiguous', query: raw, candidates: contactMatches.slice(0, 5) };
  }

  // ── 3. Observed senders — real people the mailbox has already spoken through ─
  const observedMatches = dedupeByIdentity(
    observed
      .filter((o) => tokensContained(tokens, o.name))
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
      .map((o) =>
        fromObserved(o, `"${o.name}" was observed as a sender${o.count ? ` in ${o.count} message(s)` : ''}`),
      ),
  );
  if (observedMatches.length === 1) {
    return { state: 'resolved', person: observedMatches[0], alternates: [] };
  }
  if (observedMatches.length > 1) {
    return { state: 'ambiguous', query: raw, candidates: observedMatches.slice(0, 5) };
  }

  return { state: 'unknown', query: raw };
}

/**
 * The search keys a resolution licenses, most precise first.
 *
 * Derived from the RESOLVED identity — an exact address when the identity is
 * known, otherwise the name as typed. Never a guess: an unresolved query keeps
 * its own text so a search is still possible, it just cannot claim a person.
 */
export function personSearchKeys(query: string, identity: PersonIdentityResult): string[] {
  if (identity.state === 'resolved') {
    const keys: string[] = [];
    if (identity.person.email) keys.push(identity.person.email);
    if (identity.person.name) keys.push(identity.person.name);
    return [...new Set(keys.filter(Boolean))];
  }
  const raw = String(query ?? '').trim();
  return raw ? [raw] : [];
}
