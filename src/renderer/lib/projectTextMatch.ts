/**
 * "Does this text concern one of these projects?" — the matching engine shared
 * by every Outlook watcher (mail, calendar, and whatever reads next).
 *
 * Extracted out of `inboxWatcher.ts` when `calendarWatcher.ts` needed the exact
 * same five-tier match (project number → full name → distinctive word →
 * abbreviation → known sender) over a different input shape. Duplicating it
 * would have been the same drift risk this codebase keeps hitting elsewhere
 * (`taskStatus.ts`, `riskStatus.ts`): two copies of one rule that quietly stop
 * agreeing.
 */

export interface ProjectRef {
  id: string;
  name: string;
  projectNr?: string;
}

export interface TextMatch {
  projectId: string;
  projectName: string;
  /** Why it matched — shown to the planner so the reasoning is inspectable. */
  matchedOn: string;
}

/** How much of the (already normalised) body to search — see `matchTextToProject`. */
export const MATCH_BODY_CHARS = 1600;

/**
 * Normalise for comparison: lowercase, and collapse the punctuation that varies
 * between how a project is named and how it is typed in a subject line.
 *
 * The comma matters more than it looks. A real subject is
 * "RE: M-hús, loftræsing í varðveisluhúsi" — with only `-_.` stripped, the
 * abbreviation "m hús" is followed by a comma rather than a space and the match
 * silently fails. That is the exact shape of bug this whole module is at risk
 * of: it looks implemented and matches nothing.
 */
export function normalizeText(s: string): string {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[\s\-_.,;:!?()[\]{}/\\"'|]+/g, ' ')
    .trim();
}

/**
 * Fold the Icelandic DEFINITE ARTICLE off a word, for comparison only.
 *
 * "húsið" and "hús" are one word wearing the article — a suffix in Icelandic,
 * not a separate word — and both get typed: the project's canonical name is
 * "Menningarhús í Skagafirði" while Gunnar says "m-húsið" and mail says "M-hús".
 * Without the fold the abbreviation rule reads "húsið" against the project
 * token "menningarhús", fails, and the very shorthand this release exists for
 * silently matches nothing (verified live: the Harpa mail's subject is
 * "RE: M-hús, brunahólfun í kjallara" and the user's phrase is "m-húsið").
 *
 * Accents are NEVER stripped — "M-hus" is not "M-hús" until proven otherwise,
 * the same rule `teamRollup.ts` applies to people's names. Only the article is
 * removed, and only when enough word remains to keep it a word.
 */
const DEFINITE_SUFFIXES = ['ið', 'inn', 'ins', 'num', 'nni', 'nar', 'nir', 'sins'];

export function foldDefiniteWord(word: string): string {
  const lower = word.toLowerCase();
  for (const suffix of DEFINITE_SUFFIXES) {
    // Keep at least three characters of the word ("húsið" → "hús"); anything
    // shorter is not a word with an article, it is a word that happens to end
    // in those letters.
    if (lower.length >= suffix.length + 3 && lower.endsWith(suffix)) {
      return lower.slice(0, -suffix.length);
    }
  }
  return lower;
}

/** `normalizeText`, with each word's definite article folded off. */
export function normalizeTextFolded(s: string): string {
  return normalizeText(s)
    .split(' ')
    .filter(Boolean)
    .map(foldDefiniteWord)
    .join(' ');
}

/**
 * Distinctive words from a project name, for a looser match than the full name.
 *
 * "Menningarhúsið í Skagafirði" is rarely typed in full in a subject line —
 * "M-hús" and "M-Hús samræming" are what actually arrive. Matching on the whole
 * name would therefore never fire, which is the failure mode where a feature
 * looks implemented and does nothing.
 */
export function projectTokens(name: string): string[] {
  const stop = new Set(['the', 'and', 'for', 'með', 'og', 'í', 'á', 'um', 'við', 'af']);
  return normalizeText(name)
    .split(' ')
    .filter((w) => w.length >= 4 && !stop.has(w));
}

/**
 * "<letter> <word>" shapes in a normalised subject/body — the residue of an
 * abbreviation like "M-hus" once punctuation has been collapsed to a space.
 * Requires 3+ letters after the initial so "a of" and "3 new" cannot match.
 */
const ABBREV_RE = /(?:^|\s)([a-zà-ÿ])\s+([a-zà-ÿ]{3,})(?=\s|$)/g;

/**
 * Does this subject+body concern one of these projects?
 *
 * Returns the first match. Something about two projects at once is rare, and
 * raising it once against the strongest signal beats raising it twice.
 */
export function matchTextToProject(
  subject: string,
  body: string,
  senderEmail: string,
  senderName: string,
  projects: ProjectRef[],
  knownContacts: Map<string, string[]> = new Map()
): TextMatch | null {
  const best = matchAllTextToProjects(subject, body, senderEmail, senderName, projects, knownContacts)[0];
  return best ? { projectId: best.projectId, projectName: best.projectName, matchedOn: best.matchedOn } : null;
}

/** The bounded reason vocabulary, so a caller can decide what to do with it. */
export type MatchTier = 'number' | 'name' | 'abbreviation' | 'contact' | 'token';

/**
 * Tiers strongest → weakest. THE ordering for the text engine, and the one
 * `association.ts` cross-checks its own signal table against — a second hand-kept
 * order is how two modules quietly stop agreeing.
 */
export const MATCH_TIER_ORDER: readonly MatchTier[] = [
  'number',
  'name',
  'abbreviation',
  'contact',
  'token',
];

export interface ProjectTextCandidate extends TextMatch {
  tier: MatchTier;
}

/**
 * Every project this text plausibly concerns, strongest signal first.
 *
 * `matchTextToProject` answers "which project is this?" and is deliberately
 * lossy. Communications association must instead answer a question with FOUR
 * answers (trusted / ambiguous / unresolved / none), because a wrong project
 * association is how a proposed change ends up on the wrong project record —
 * the one failure this whole feature exists to make impossible. So the same
 * five tiers are evaluated per project and returned with their strength rather
 * than collapsed to the first hit.
 *
 * The order (`MATCH_TIER_ORDER`) follows how Verkís actually files work: a project
 * number is how a job is identified, a full name is deliberate, an abbreviation is
 * how people write quickly, and a single distinctive word is a genuine signal but
 * the weakest one.
 */
export function matchAllTextToProjects(
  subject: string,
  body: string,
  senderEmail: string,
  senderName: string,
  projects: ProjectRef[],
  knownContacts: Map<string, string[]> = new Map()
): ProjectTextCandidate[] {
  // A digest email (Forma hourly summary) puts its project header well past a
  // naive short cutoff — "ARKÍS EU • Menningarhús í Skagafirði" landed outside
  // an old 600-char window on a real one. This is wide enough to give that
  // room without pulling in a footer/disclaimer block, which can legitimately
  // name other projects and cause a false match.
  const haystack = `${normalizeText(subject)} ${normalizeText(body).slice(0, MATCH_BODY_CHARS)}`;
  // The same haystack with each word's definite article folded off, so
  // "Menningarhúsið"/"m-húsið" compare against the canonical "Menningarhús".
  const haystackFolded = `${normalizeTextFolded(subject)} ${normalizeTextFolded(body).slice(0, MATCH_BODY_CHARS)}`;
  const out: ProjectTextCandidate[] = [];
  for (const p of projects) {
    // 1. Project number — the strongest signal, and how Verkís actually files things.
    const nr = String(p.projectNr ?? '').trim();
    if (nr && nr.length >= 4 && haystack.includes(nr.toLowerCase())) {
      out.push({ projectId: p.id, projectName: p.name, matchedOn: `project no. ${nr}`, tier: 'number' });
      continue;
    }

    // 2. Full project name.
    const full = normalizeText(p.name);
    const fullFolded = normalizeTextFolded(p.name);
    if (full.length >= 4 && (haystack.includes(full) || haystackFolded.includes(fullFolded))) {
      out.push({ projectId: p.id, projectName: p.name, matchedOn: 'project name', tier: 'name' });
      continue;
    }

    // 3. An abbreviation of a compound name, read FROM the text.
    //
    // Real mail says "M-hús", never "Menningarhúsið í Skagafirði". Generating a
    // guess from the token does not work — the abbreviation takes a syllable
    // from the MIDDLE of the compound ("menningar-HÚS-ið"), not the end. So
    // instead: pull "<letter> <word>" shapes out of the text and ask whether
    // any project token both starts with that letter and contains that word.
    // Run over both haystacks so "m húsið" (folded to "m hús") matches too.
    let abbreviated = false;
    for (const source of haystackFolded === haystack ? [haystack] : [haystack, haystackFolded]) {
      for (const [, initial, rest] of source.matchAll(ABBREV_RE)) {
        for (const rawToken of projectTokens(p.name)) {
          const folded = foldDefiniteWord(rawToken);
          const forms = folded === rawToken ? [rawToken] : [rawToken, folded];
          if (forms.some((token) => token.length >= 6 && token.startsWith(initial) && token.includes(rest))) {
            out.push({
              projectId: p.id,
              projectName: p.name,
              matchedOn: `"${initial}-${rest}" (abbreviation of "${rawToken}")`,
              tier: 'abbreviation',
            });
            abbreviated = true;
            break;
          }
        }
        if (abbreviated) break;
      }
      if (abbreviated) break;
    }
    if (abbreviated) continue;

    // 4. The sender already appears in this project's correspondence. A real
    //    signal, never an identification — consultants correspond on three
    //    projects at once, which is why `association.ts` refuses to resolve on
    //    this tier alone.
    const senders = knownContacts.get(p.id) ?? [];
    const from = normalizeText(senderEmail) || normalizeText(senderName);
    if (from && senders.some((s) => normalizeText(s) === from)) {
      out.push({
        projectId: p.id,
        projectName: p.name,
        matchedOn: `${senderName} already corresponds on this project`,
        tier: 'contact',
      });
      continue;
    }

    // 5. A distinctive word from the name. Recorded, never the sole basis for a
    //    trusted association — see `association.ts`.
    for (const rawToken of projectTokens(p.name)) {
      const folded = foldDefiniteWord(rawToken);
      if (haystack.includes(rawToken) || haystackFolded.includes(folded)) {
        out.push({
          projectId: p.id,
          projectName: p.name,
          matchedOn: `"${rawToken}"`,
          tier: 'token',
        });
        break;
      }
    }
  }

  out.sort((a, b) => MATCH_TIER_ORDER.indexOf(a.tier) - MATCH_TIER_ORDER.indexOf(b.tier));
  return out;
}
