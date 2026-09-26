/**
 * Candidate RANKING — project-scoped semantic entity retrieval.
 *
 * WHY THIS EXISTS
 *
 * `collectEntityCandidates` used to admit a row only when the communication
 * LITERALLY contained its reference number or its full title. That is sound and
 * useless: the ordinary case in construction correspondence is a message that is
 * plainly about a live question without naming it. The canonical example —
 *
 *   RFI-031  "Foundation detail clarification"
 *   question "Confirm reinforcement arrangement around lift pit."
 *
 *   email: "We checked the lift pit detail with the structural engineer. Use the
 *           arrangement shown on drawing A-402; no additional bars are required."
 *
 * — contains neither `RFI-031` nor `Foundation detail clarification`, so the
 * model was handed an empty candidate list and correctly produced an
 * information-only finding. The answer was in the mailbox and Atlas could not
 * reach it.
 *
 * WHAT THIS IS NOT
 *
 * It does not decide anything. Retrieval PROPOSES candidates; the model
 * interprets the message against them; `findings.ts` validates that the chosen
 * id came from the list and that the evidence is really in the source; and
 * `projectAuthority` decides whether anything may become a proposal. The
 * canonical-id guarantee is untouched: every candidate here is a real row of the
 * ONE project the association engine already trusted, so the model still cannot
 * name an entity that does not exist or that belongs to another project.
 *
 * HOW IT RANKS, AND WHY NOT EMBEDDINGS
 *
 * Deliberately lexical, deterministic and pure. The app has an embedding stack,
 * but it is a DOCUMENT store (`chunk_embeddings`, written by the ingest worker
 * for notebook sources); there is no persisted vector for a register row, and
 * building one would mean a second index to keep in step with every task and RFI
 * write — a new source of truth, which this codebase does not add casually. The
 * signal that actually discriminates here is lexical: a PM writes "lift pit" and
 * the RFI question says "lift pit".
 *
 * The scarcity weighting is the part that makes it work. A token appearing in
 * most candidates of the project ("concrete", "design") is worth little; a token
 * appearing in one or two ("lift", "A-402", "reinforcement") is worth a lot.
 * That is a document-frequency measured over the candidate set itself, computed
 * fresh each call — no corpus to maintain, and it adapts to the project.
 *
 * An empty result stays empty. "No plausible row" is a real answer and must
 * remain one: a ranker that always returns something teaches the model that
 * every message is about something.
 */

import type { EntityType } from './types';

/** The minimum shape the ranker needs; `EntityCandidate` satisfies it. */
export interface RankableEntity {
  id: string;
  entityType: EntityType;
  /** What a person calls it: `RFI-031`, `AF-102`, or the title. */
  label: string;
  status: string;
  date?: number | null;
  /** One line of extra context for the model (subject, assignee, score). */
  detail?: string;
  /**
   * The row's own descriptive text — an RFI's question, a task's description, a
   * deliverable's expected content. This is what makes semantic retrieval
   * possible at all: it is where "lift pit" actually lives.
   */
  searchText?: string;
  /** Set when a thread-memory link already connects this entity to the message. */
  threadLinked?: boolean;
}

export interface RankedEntity extends RankableEntity {
  score: number;
  /** Why it was offered — shown to the model, and useful when tuning. */
  matchedOn: string;
}

/**
 * Words that carry no discriminating power in either language the app works in.
 * Small on purpose: every entry is a word that would otherwise create a false
 * match on almost any construction message.
 */
const STOPWORDS = new Set([
  // Icelandic
  'og', 'er', 'ad', 'að', 'the', 'um', 'af', 'til', 'vid', 'við', 'sem', 'ekki',
  'fyrir', 'med', 'með', 'fra', 'frá', 'inn', 'ut', 'út', 'hja', 'hjá', 'þvi',
  'thvi', 'þetta', 'thetta', 'hinn', 'hin', 'hitt', 'eins', 'og', 'svo', 'meira',
  'vera', 'verdur', 'verður', 'var', 'eru', 'hafa', 'hefur', 'skal', 'skulu',
  // English
  'about', 'with', 'from', 'that', 'this', 'have', 'has', 'had', 'will', 'would',
  'should', 'could', 'been', 'being', 'they', 'their', 'them', 'there', 'here',
  'what', 'when', 'where', 'which', 'while', 'your', 'yours', 'ours', 'than',
  'then', 'also', 'into', 'over', 'under', 'after', 'before', 'please', 'kind',
  'regards', 'best', 'sent', 'received', 'subject', 'email',
]);

const MIN_TOKEN_CHARS = 3;

/**
 * Normalise to comparison tokens: lowercase, letters/digits/dot only, and
 * separated. Dots survive so `a-402` and `5.3` stay one token rather than two.
 *
 * EXPORTED because the communication-search ranking must use the SAME token
 * rule as the entity ranking — two copies of "what counts as a word" is exactly
 * the drift `taskStatus.ts` and `riskStatus.ts` exist to prevent.
 */
export function contentTokens(text: string): string[] {
  return tokenize(text);
}

function tokenize(text: string): string[] {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9.\u00e1\u00e9\u00ed\u00f3\u00fa\u00fd\u00fe\u00e6\u00f6\u00f0\u00e1]+/gi, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length >= MIN_TOKEN_CHARS && !STOPWORDS.has(t));
}

function squash(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s\-_./]+/g, '')
    .replace(/\d+/g, (digits) => String(Number(digits)));
}

/**
 * A crude stem, and crude is the right amount here.
 *
 * Icelandic inflects and compounds freely: the register holds `Seinkun` while the
 * email says `seinkað`, and `steypa` / `steypu` / `steypt` are one word wearing
 * four endings. Exact token equality therefore misses the very pairs a PM would
 * call obviously the same, which is a silent failure — the candidate simply does
 * not appear and the model is told there is nothing.
 *
 * `STEMMER_CHARS` leading characters is the whole algorithm. It is deliberately
 * NOT a linguistic stemmer: `veður`/`veðurs` share five, `seinkað`/`seinkun`
 * share five, `steypa`/`steypu` share five — and `membrane`/`member` share only
 * three, which is below the threshold. Short words are compared whole, so `pit`
 * and `pits` are not merged but two `pit`s are.
 */
const STEMMER_CHARS = 5;
/** Exported for the same reason as `contentTokens`: one stemmer, one rule. */
export function stemToken(token: string): string {
  return token.length > STEMMER_CHARS ? token.slice(0, STEMMER_CHARS) : token;
}
function stem(token: string): string {
  return stemToken(token);
}

// ── Compound-aware matching (Phase 3) ────────────────────────────────────────
//
// Icelandic compounds are one word where English has two: the register holds
// `lyftugryfja` while the email says `gryfjuna`, and `járnbending` meets
// `viðbótarjárnbendingu`. The five-character stem cannot see either pair — it
// compares the START of each token, and the shared meaning moves to the MIDDLE
// of the compound. The canonical Phase 3 case (the lift-pit email that never
// says "RFI-031") fails on exactly this.
//
// So a second, deliberately bounded rule joins the stem: two tokens match when
// the shorter one's five-character stem appears at a JOIN inside the longer one
// (position > 0, longer token ≥ 8 characters, shorter ≥ 5). The stem rule
// already covers the prefix position, so this only ever adds the compound case.
// It is a heuristic, and it is confined to RETRIEVAL — it can offer a
// candidate, never decide truth, so a false join costs a little context, not a
// wrong write.
//
// Deliberately NOT folded into `rankEntityCandidates` below: that ranking's
// admission arithmetic is tuned against the communications end-to-end corpus,
// and Phase 3 must not silently change its behaviour. One owner of the RULES,
// two consumers with their own thresholds.

/** The shortest token that can be the contained half of a compound match. */
export const COMPOUND_MIN_SHORT = 5;
/** The shortest token a compound match can be found INSIDE. */
export const COMPOUND_MIN_LONG = 8;

// ── Short-root compound carve-out (Phase 3B) ─────────────────────────────────
//
// The independent Phase 3 review found the remaining B-krones miss: four-
// character Icelandic roots (`gólf` / `gólfið` / `gólfþol` / `gólfplata`) are
// three different five-character stems, and the compound rule refuses a shorter
// token below five characters — so a floor row whose only connection to the
// request is *gólf* is unreachable. The same limit applies to `loft`, `járn`,
// `stál`, `gler` and the three-character roots.
//
// Lowering `STEMMER_CHARS` to four is deliberately NOT the fix: it would widen
// every window (the compound rule would join `stöð` inside `undirstöður` to the
// stem of `stöðuna` — a known false positive) and would merge English pairs the
// five-character stem protects (`membrane`/`member`), and it would silently
// change the communications ranking.
//
// So the carve-out is COMPOUND-ONLY and ROOT-BOUNDED: a small, declared set of
// four-character construction roots. A token "carries" a root when it starts
// with it or contains it later (a compound join, with at least three characters
// of lead-in — a one- or two-letter lead-in is not a compound modifier). Two
// tokens match on a shared root only when AT LEAST ONE side carries it at token
// START; that single condition is what keeps `burðarveggur` off `milliveggur`
// (both carry VEGG at a join) while `veggur` still relates to both.
//
// The set is tiny and linguistically motivated, not a dictionary: each root is
// the one the phase's corpus families demand (floor, wall, pipe), each is a core
// construction noun, and choosing MORE roots is a product decision with its own
// evidence (the review's `loft`, `járn`, `stál`, `gler`, `þak`, `rör`, `múr`
// are measured in the 3B corpus as recorded limitations, not adopted here). The
// `lögn` root is spelled without the plural's `lagn` allomorph on purpose:
// adopting it would conflate `lagning` (floor LAYING), which lives in this very
// domain. A root occurrence with fewer than three lead-in characters is not a
// compound (`sveggja`, the archaic verb, does not match `veggur`).
//
// The match is SOLID, the same weight class as a shared word: the root is
// allowlisted precisely because it is high-specificity (`gólf` is a floor and
// nothing else), so a floor request reaching floor evidence is a real subject
// match, not a join to be corroborated twice. The generic five-character window
// above remains `compound`; `rankEntityCandidates` does not use either rule and
// keeps its own thresholds.

/** Declared four-character construction roots for the compound-only carve-out. */
export const SHORT_COMPOUND_ROOTS: readonly string[] = ['gólf', 'vegg', 'lögn'];
/** A join occurrence needs this much lead-in to count as a compound. */
const SHORT_ROOT_MIN_LEAD_CHARS = 3;

/**
 * Which declared roots a token carries: `atStart` (token equals the root or
 * begins with it) and `anywhere` (either at start or at a compound join).
 */
function shortRootsOf(token: string): { atStart: Set<string>; anywhere: Set<string> } {
  const atStart = new Set<string>();
  const anywhere = new Set<string>();
  for (const root of SHORT_COMPOUND_ROOTS) {
    if (token.startsWith(root)) {
      atStart.add(root);
      anywhere.add(root);
      continue;
    }
    let from = 0;
    while (from <= token.length - root.length) {
      const at = token.indexOf(root, from);
      if (at < 0) break;
      if (at >= SHORT_ROOT_MIN_LEAD_CHARS) {
        anywhere.add(root);
        break;
      }
      from = at + 1;
    }
  }
  return { atStart, anywhere };
}

/**
 * The carve-out itself, symmetric in role but not in position: a shared root
 * counts when either token carries it at start.
 */
function shortRootMatch(matcher: TextMatcher, token: string): boolean {
  if (token.length < 4) return false;
  const roots = shortRootsOf(token);
  if (roots.anywhere.size === 0) return false;
  for (const root of roots.anywhere) {
    if (matcher.rootsAtStart.has(root)) return true;
  }
  for (const root of roots.atStart) {
    if (matcher.rootsAnywhere.has(root)) return true;
  }
  return false;
}

/** A prebuilt view of one text's tokens, so many probes can be matched fast. */
export interface TextMatcher {
  tokens: Set<string>;
  stems: Set<string>;
  /** Five-character stems appearing at a JOIN inside a longer token. */
  joinPieces: Set<string>;
  /** Declared short roots carried at token start (Phase 3B). */
  rootsAtStart: Set<string>;
  /** Declared short roots carried anywhere in a token (Phase 3B). */
  rootsAnywhere: Set<string>;
}

/** Build the matcher for the text a probe is compared AGAINST. */
export function buildTextMatcher(text: string): TextMatcher {
  const tokens = new Set(tokenize(text));
  const stems = new Set([...tokens].map(stem));
  const joinPieces = new Set<string>();
  const rootsAtStart = new Set<string>();
  const rootsAnywhere = new Set<string>();
  for (const token of tokens) {
    if (token.length >= COMPOUND_MIN_LONG) {
      // Every five-character window after position 0 is a possible compound join.
      for (let i = 1; i + STEMMER_CHARS <= token.length; i++) {
        joinPieces.add(token.slice(i, i + STEMMER_CHARS));
      }
    }
    const roots = shortRootsOf(token);
    for (const root of roots.atStart) rootsAtStart.add(root);
    for (const root of roots.anywhere) rootsAnywhere.add(root);
  }
  return { tokens, stems, joinPieces, rootsAtStart, rootsAnywhere };
}

/**
 * One token matched against a prebuilt matcher: exact, stemmed, short-root, or
 * compound. Returns the kind so a caller can weight a compound match below a
 * solid one.
 *
 * The compound check is SYMMETRIC, and that matters: `viðbótarjárnbendingu`
 * (the email) contains the anchor's `járnbendingu` at a join just as much as
 * the anchor's `lyftugryfju` contains the email's `gryfjuna`. Matching one
 * direction only would find one of the two canonical pairs and not the other.
 */
export function tokenMatchKind(
  matcher: TextMatcher,
  token: string
): 'exact' | 'stem' | 'root' | 'compound' | null {
  if (!token) return null;
  if (matcher.tokens.has(token)) return 'exact';
  if (matcher.stems.has(stem(token))) return 'stem';
  if (shortRootMatch(matcher, token)) return 'root';
  if (token.length >= COMPOUND_MIN_SHORT && matcher.joinPieces.has(token.slice(0, STEMMER_CHARS))) {
    return 'compound';
  }
  // The reverse direction: THIS token is the compound, and a matcher token's
  // stem sits at one of its joins.
  if (token.length >= COMPOUND_MIN_LONG) {
    for (let i = 1; i + STEMMER_CHARS <= token.length; i++) {
      if (matcher.stems.has(token.slice(i, i + STEMMER_CHARS))) return 'compound';
    }
  }
  return null;
}

/** The probe's own content tokens that match the matcher — by any of the rules. */
export function matchedTokens(matcher: TextMatcher, probe: string): string[] {
  const out: string[] = [];
  for (const token of tokenize(probe)) {
    if (tokenMatchKind(matcher, token)) out.push(token);
  }
  return out;
}

/**
 * The same matches, WITH the rule each one fired on — because the kinds are
 * not equally strong evidence and a caller that cannot tell them apart has to
 * treat a compound join as if it were a shared word.
 *
 * A compound join is a five-character window at an arbitrary position inside a
 * longer token, so it finds the real Icelandic pairs (`lyftugryfju`/`gryfjuna`)
 * and also the ones that merely share a very common head: `starfsmaður`/
 * `maðurinn`, `undirstöður`/`stöðuna`, `framleiðslu`/`leiðslur`. Measured on a
 * realistic request ("undirstöður og framleiðslu"), two of the three rows
 * selected were joins of that second kind. The join is worth keeping — it is
 * what makes the lift-pit case work — but it is corroboration, not a reason on
 * its own, and only a caller holding the kinds can enforce that.
 *
 * A `root` match (Phase 3B) is the opposite: a declared, high-specificity
 * four-character root, so it carries the same weight as a shared word.
 */
export function matchedTokenKinds(
  matcher: TextMatcher,
  probe: string
): Array<{ token: string; kind: 'exact' | 'stem' | 'root' | 'compound' }> {
  const out: Array<{ token: string; kind: 'exact' | 'stem' | 'root' | 'compound' }> = [];
  const seen = new Set<string>();
  for (const token of tokenize(probe)) {
    if (seen.has(token)) continue;
    const kind = tokenMatchKind(matcher, token);
    if (!kind) continue;
    seen.add(token);
    out.push({ token, kind });
  }
  return out;
}

/** The scored signals, in the order they are considered. */
export const CANDIDATE_SIGNAL_WEIGHTS = {
  /** The entity's reference number or code appears verbatim in the message. */
  exactIdentifier: 100,
  /**
   * A thread-memory link already connects this entity to the conversation.
   *
   * A PRIOR, not an override: it is deliberately below a strong semantic match
   * (several distinctive shared tokens) so that a thread once grounded to the
   * wrong row cannot out-rank the row this message is demonstrably about. Memory
   * supplies a candidate; it does not decide truth.
   */
  threadLinked: 6,
  /** The full label appears as one contiguous run in the message. */
  labelPhrase: 45,
  /** Per distinctive (rare) token shared between message and label. */
  labelToken: 14,
  /** Per distinctive token shared between message and the row's descriptive text. */
  bodyToken: 9,
  /** Per ordinary (common) token shared with the label. */
  labelTokenCommon: 4,
  /**
   * Per ordinary token shared with the descriptive text.
   *
   * Set so that TWO shared words is exactly `MIN_CANDIDATE_SCORE` and ONE is not.
   * That is the admission rule stated arithmetically rather than as a second
   * condition: a single shared word is a coincidence ("required" appears in half
   * of all construction email), two is a subject. The distinctive weights above
   * then decide what ORDER they appear in, which is a different question.
   */
  bodyTokenCommon: 3,
} as const;

/**
 * How many shared tokens it takes before the SEMANTIC signal is applied at all.
 *
 * This is the rule that separates meaning from coincidence, and it exists because
 * a single shared word proves nothing: the lift-pit email and an unrelated RFI
 * about roof membranes share exactly one content word ("required"), and without
 * this floor that one word was enough to offer the wrong row.
 *
 * Two shared content words is the smallest overlap that a person would call
 * "about the same thing" — and it is what makes the canonical case work, since
 * the email and the RFI question share `lift`, `pit`, `arrangement` and
 * `reinforcement`.
 */
const MIN_SEMANTIC_OVERLAP = 2;

/** Below this, a candidate is noise and is dropped. */
export const MIN_CANDIDATE_SCORE = 6;

/** How many candidates the model is shown, across all types. */
export const MAX_RANKED_CANDIDATES = 8;

/** At most this many of one type, so one register cannot crowd out the rest. */
export const MAX_RANKED_PER_TYPE = 4;

/**
 * Rank the project's rows against a message.
 *
 * Pure and synchronous: the caller lists the rows (one project only), and this
 * decides which few are worth showing the model. Ordering is deterministic —
 * score descending, then entity type, then id — so a test can assert an exact
 * sequence rather than a shape, and so the same message always produces the same
 * packet.
 */
export function rankEntityCandidates(
  entities: RankableEntity[],
  messageText: string,
  options: { maxCandidates?: number; maxPerType?: number; minScore?: number } = {},
): RankedEntity[] {
  const maxCandidates = options.maxCandidates ?? MAX_RANKED_CANDIDATES;
  const maxPerType = options.maxPerType ?? MAX_RANKED_PER_TYPE;
  const minScore = options.minScore ?? MIN_CANDIDATE_SCORE;

  if (entities.length === 0) return [];

  const haystackSquashed = squash(messageText);
  const messageTokens = new Set(tokenize(messageText));
  // Stems, so `seinkað` finds `Seinkun` and `veður` finds `veðurs`.
  const messageStems = new Set([...messageTokens].map(stem));

  // Document frequency over THIS project's candidate set: how many rows a token
  // appears in. A token in nearly every row says nothing; a token in one or two
  // is what the message is really about.
  const documentFrequency = new Map<string, number>();
  for (const entity of entities) {
    const seen = new Set([...tokenize(entity.label), ...tokenize(entity.searchText ?? '')]);
    for (const token of seen) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
  }
  const total = entities.length;
  const isDistinctive = (token: string) => {
    const df = documentFrequency.get(token) ?? 0;
    return df > 0 && df <= Math.max(1, Math.floor(total * 0.25));
  };

  /** Tokens this message and this text share, by stem rather than by spelling. */
  const sharedTokens = (text: string): string[] => {
    const out: string[] = [];
    for (const token of tokenize(text)) {
      if (messageTokens.has(token) || messageStems.has(stem(token))) out.push(token);
    }
    return out;
  };

  const scored: RankedEntity[] = [];
  for (const entity of entities) {
    let score = 0;
    const reasons: string[] = [];

    // The two STRONG signals, computed once and used for both the score and the
    // admission decision below. Written once deliberately: two copies of "does
    // this message name it" is two chances for the rule to mean two things.
    const identifier = squash(entity.label);
    const namesIt = identifier.length >= 3 && haystackSquashed.includes(identifier);
    const labelSquashed = squash(entity.label);
    const labelPhrase =
      labelSquashed.length >= MIN_LABEL_CHARS_FOR_PHRASE && haystackSquashed.includes(labelSquashed);

    // 1. An exact identifier is worth more than every soft signal combined: a
    //    message that writes `RFI-031` is about RFI-031, full stop.
    if (namesIt) {
      score += CANDIDATE_SIGNAL_WEIGHTS.exactIdentifier;
      reasons.push(`names "${entity.label}"`);
    }

    // 2. Thread memory — the same conversation has already been about this row.
    if (entity.threadLinked) {
      score += CANDIDATE_SIGNAL_WEIGHTS.threadLinked;
      reasons.push('this thread was already about it');
    }

    // 3. The whole label as a phrase.
    if (labelPhrase) {
      score += CANDIDATE_SIGNAL_WEIGHTS.labelPhrase;
      reasons.push('its name appears in the message');
    }

    // 4. Token overlap, weighted by how rare each shared token is in this project.
    const labelShared = sharedTokens(entity.label);
    const bodyShared = sharedTokens(entity.searchText ?? '');
    const sharedCount = labelShared.length + bodyShared.length;

    // ── Admission, as a RULE rather than as arithmetic ────────────────────
    //
    // A row is offered when this message NAMES it (an exact identifier or its
    // full label), when the thread already established it, or when at least two
    // content words are shared. The weights below decide the ORDER; they must not
    // decide existence, because "two shared words" is a statement about meaning
    // and no combination of weights expresses it reliably across registers of
    // different sizes.
    const semantic = sharedCount >= MIN_SEMANTIC_OVERLAP;
    if (!namesIt && !labelPhrase && !entity.threadLinked && !semantic) continue;

    for (const token of labelShared) {
      if (semantic && isDistinctive(token)) {
        score += CANDIDATE_SIGNAL_WEIGHTS.labelToken;
        reasons.push(`shares "${token}"`);
      } else {
        score += CANDIDATE_SIGNAL_WEIGHTS.labelTokenCommon;
      }
    }
    for (const token of bodyShared) {
      if (semantic && isDistinctive(token)) {
        score += CANDIDATE_SIGNAL_WEIGHTS.bodyToken;
        reasons.push(`its description shares "${token}"`);
      } else {
        score += CANDIDATE_SIGNAL_WEIGHTS.bodyTokenCommon;
      }
    }

    if (score < minScore && !entity.threadLinked) continue;
    // A candidate with no reason at all would be pure arithmetic. When nothing
    // scored as "distinctive" (ordinary in a small register, where frequency
    // says little), name the words that overlapped anyway — the model is
    // deciding a RELATIONSHIP, and "shares 'lift', 'pit'" is what lets it judge.
    const sharedWords = [...new Set([...labelShared, ...bodyShared])];
    scored.push({
      ...entity,
      score,
      matchedOn:
        reasons.length > 0
          ? [...new Set(reasons)].slice(0, 3).join('; ')
          : sharedWords.length > 0
            ? `shares ${sharedWords.slice(0, 3).map((w) => `"${w}"`).join(', ')}`
            : 'related wording',
    });
  }

  const typeRank: Record<EntityType, number> = { rfi: 0, deliverable: 1, task: 2, risk: 3 };
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (typeRank[a.entityType] !== typeRank[b.entityType]) {
      return typeRank[a.entityType] - typeRank[b.entityType];
    }
    return a.id.localeCompare(b.id);
  });

  const perType = new Map<EntityType, number>();
  const out: RankedEntity[] = [];
  for (const candidate of scored) {
    if (out.length >= maxCandidates) break;
    const used = perType.get(candidate.entityType) ?? 0;
    if (used >= maxPerType) continue;
    perType.set(candidate.entityType, used + 1);
    out.push(candidate);
  }
  return out;
}

/** A label shorter than this is too generic to count as a phrase match. */
const MIN_LABEL_CHARS_FOR_PHRASE = 5;
