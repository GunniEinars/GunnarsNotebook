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
  // A digest email (Forma hourly summary) puts its project header well past a
  // naive short cutoff — "ARKÍS EU • Menningarhús í Skagafirði" landed outside
  // an old 600-char window on a real one. This is wide enough to give that
  // room without pulling in a footer/disclaimer block, which can legitimately
  // name other projects and cause a false match.
  const haystack = `${normalizeText(subject)} ${normalizeText(body).slice(0, MATCH_BODY_CHARS)}`;

  for (const p of projects) {
    // 1. Project number — the strongest signal, and how Verkís actually files things.
    const nr = String(p.projectNr ?? '').trim();
    if (nr && nr.length >= 4 && haystack.includes(nr.toLowerCase())) {
      return { projectId: p.id, projectName: p.name, matchedOn: `project no. ${nr}` };
    }

    // 2. Full project name.
    const full = normalizeText(p.name);
    if (full.length >= 4 && haystack.includes(full)) {
      return { projectId: p.id, projectName: p.name, matchedOn: 'project name' };
    }

    // 3. A distinctive word from the name.
    for (const token of projectTokens(p.name)) {
      if (haystack.includes(token)) {
        return { projectId: p.id, projectName: p.name, matchedOn: `"${token}"` };
      }
    }

    // 4. An abbreviation of a compound name, read FROM the text.
    //
    // Real mail says "M-hús", never "Menningarhúsið í Skagafirði". Generating a
    // guess from the token does not work — the abbreviation takes a syllable
    // from the MIDDLE of the compound ("menningar-HÚS-ið"), not the end. So
    // instead: pull "<letter> <word>" shapes out of the text and ask whether
    // any project token both starts with that letter and contains that word.
    for (const [, initial, rest] of haystack.matchAll(ABBREV_RE)) {
      for (const token of projectTokens(p.name)) {
        if (token.length >= 6 && token.startsWith(initial) && token.includes(rest)) {
          return {
            projectId: p.id,
            projectName: p.name,
            matchedOn: `"${initial}-${rest}" (abbreviation of "${token}")`,
          };
        }
      }
    }

    // 5. The sender already appears in this project's correspondence.
    const senders = knownContacts.get(p.id) ?? [];
    const from = normalizeText(senderEmail) || normalizeText(senderName);
    if (from && senders.some((s) => normalizeText(s) === from)) {
      return {
        projectId: p.id,
        projectName: p.name,
        matchedOn: `${senderName} already corresponds on this project`,
      };
    }
  }

  return null;
}
