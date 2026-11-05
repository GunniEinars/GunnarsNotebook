/**
 * CURRENT-APPLICATION-STATE QUESTIONS — the narrow half of "grounded answers".
 *
 * The failure this closes: asked "Do I have any active Missions?" with an active
 * Mission on record, Atlas answered that nothing was on record. The turn made no
 * relevant tool call, so `wasApplied()` had no result to inspect and the claim
 * checker (which validates COMPLETED-CHANGE claims) had nothing to verify. Model
 * prose is not application evidence, and an unavailable read is not an empty one.
 *
 * This module decides three things, all deterministically:
 *
 *   1. Is the user asking about the CURRENT state of a record family?
 *      ("What is a Mission?" is general conversation and is NOT a state question;
 *      "Do I have any active Missions?" is.)
 *   2. Does a sentence in the answer assert ABSENCE for that family?
 *   3. Given the application's own read, does that absence claim stand?
 *
 * It reads no database, calls no model and stores nothing. `assistant/stateEvidence.ts`
 * owns the read; `claimCheck.ts` owns the correction; the prompt gets the same
 * evidence as a verified block. ONE classifier, so the prompt, the guard and the
 * tests cannot disagree about what a state question is.
 *
 * Deliberately NARROW. A false correction on ordinary conversation is noise, and a
 * guard that cries wolf gets switched off. Only explicit first-person/portfolio
 * existence questions ("do I have", "is there", "hvaða ... eru", "eru einhverjir")
 * qualify; a definitional or analytical question never does.
 */

export type StateDomain = 'commitments' | 'tasks' | 'proposals';

/** Which commitment family the question actually names. */
export type CommitmentKind = 'mission' | 'watch' | 'reminder' | 'any';

export type StateQualifier =
  | 'any'
  | 'active'
  | 'pending'
  | 'open'
  | 'overdue'
  | 'cancelled'
  | 'completed';

export interface StateQuestion {
  domain: StateDomain;
  /**
   * For `commitments` only: the NOUN the user named. "Do I have any active
   * Missions?" must not be answered with a Watch count, and "any reminders?"
   * must not be contradicted by a pending Watch. `any` means the generic word
   * ("commitments") was used.
   */
  kind?: CommitmentKind;
  qualifier: StateQualifier;
  /** The question explicitly says "this project" / "þessu verkefni". */
  projectScoped: boolean;
  /** The question text that matched, for diagnostics and tests. */
  matchedText: string;
}

export interface StateFact {
  kind: 'mission' | 'watch' | 'reminder' | 'task' | 'proposal';
  label: string;
  status: string;
  detail?: string;
}

export interface StateEvidence {
  domain: StateDomain;
  kind?: CommitmentKind;
  /** False means the read FAILED — never an empty result. */
  ok: boolean;
  scope: 'project' | 'portfolio' | 'unknown';
  projectId?: string;
  readAt: number;
  /** Rows matching the question's own qualifier. Never a guess. */
  matches: StateFact[];
  /** Every row the read returned, whatever its status. */
  total: number;
  qualifier: StateQualifier;
  /** Why the read could not be used. Present only when `ok` is false. */
  reason?: string;
}

/** One absence claim that contradicts the application's current records. */
export interface StateAbsenceFinding {
  domain: StateDomain;
  /**
   * `present`  — the records contain matching rows; the answer says there are none.
   * `unread`   — the read failed or could not be performed, so absence is unproven.
   */
  kind: 'present' | 'unread';
  /** A short, app-composed list of the matching records (never model text). */
  facts: string;
  reason?: string;
  /**
   * The scope the read actually covered. `unknown` means the question said
   * "this project" with no project binding, so the honest correction is to ask
   * WHICH project — never to pick one or to report portfolio records.
   */
  scope?: StateEvidence['scope'];
}

const DEFINITIONAL: RegExp[] = [
  /\bwhat\s+(?:is|are|'s)\b/i,
  /\bhow\s+(?:does|do|can|should)\b/i,
  /\bexplain\b/i,
  /\bdescribe\b/i,
  /\bmeaning\s+of\b/i,
  /(?<!\p{L})hvað\s+(?:er|eru|þýðir)(?!\p{L})/iu,
  /(?<!\p{L})hvernig\s+(?:virka|virkar|virkar|virkja|gerir|fer)(?!\p{L})/iu,
  /(?<!\p{L})útskýr\p{L}*/iu,
  /(?<!\p{L})lýs\p{L}*\s+(?:fyrir|á)(?!\p{L})/iu,
];

const QUESTION_STEM =
  /^(?:do|does|is|are|have|has|did|which|what|how\s+many|how\s+much|tell\s+me|show\s+me|list|er|eru|hef|hefur|höfum|höfum\s+við|hvaða|hversu\s+marg|á\s+ég|eigum\s+við|sýndu|listaðu|finn\p{L}*\s+(?:mér|mér\s+)?)\b/iu;

const MISSION_NOUN: RegExp = /\bmissions?\b/i;
const WATCH_NOUN: RegExp =
  /\bwatch(?:es|ing)?\b|\bmonitoring\b|(?<!\p{L})vakt(?:ir|a|anir|un|in|inni)?(?!\p{L})|(?<!\p{L})fylg\p{L}*/iu;
const REMINDER_NOUN: RegExp =
  /\breminders?\b|(?<!\p{L})áminn\p{L}*|(?<!\p{L})eftirfylgn\p{L}*/iu;

const COMMITMENT_KIND_PATTERNS: Array<{ kind: CommitmentKind; pattern: RegExp }> = [
  { kind: 'mission', pattern: MISSION_NOUN },
  { kind: 'watch', pattern: WATCH_NOUN },
  { kind: 'reminder', pattern: REMINDER_NOUN },
];

/** Which commitment family(ies) a sentence names. */
export function commitmentKindsIn(text: string): CommitmentKind[] {
  const kinds = COMMITMENT_KIND_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(
    ({ kind }) => kind,
  );
  if (kinds.length > 0) return kinds;
  return /\bcommitments?\b/i.test(text) ? ['any'] : [];
}

/** Does a sentence name this commitment family? */
export function namesCommitmentKind(text: string, kind: CommitmentKind): boolean {
  if (kind === 'any') return commitmentKindsIn(text).length > 0 || /\bcommitments?\b/i.test(text);
  const entry = COMMITMENT_KIND_PATTERNS.find((k) => k.kind === kind);
  return !!entry && entry.pattern.test(text);
}

const DOMAIN_PATTERNS: Record<StateDomain, RegExp[]> = {
  commitments: [
    MISSION_NOUN,
    WATCH_NOUN,
    REMINDER_NOUN,
    /\bcommitments?\b/i,
  ],
  tasks: [
    /\btasks?\b/i,
    /\bto-?dos?\b/i,
    /(?<!\p{L})verkþá\p{L}*/iu,
    /(?<!\p{L})verkþæ\p{L}*/iu,
    /(?<!\p{L})verkefnaatr\p{L}*/iu,
  ],
  proposals: [
    /\bproposals?\b/i,
    /\bapprovals?\b/i,
    /(?<!\p{L})till[öo]g\p{L}*/iu,
    /(?<!\p{L})samþykk\p{L}*/iu,
    /(?<!\p{L})óafgreidd\p{L}*/iu,
  ],
};

const PROJECT_SCOPE: RegExp = /\b(?:this|the\s+current|current)\s+project\b|(?<!\p{L})þessu\s+verkefni(?!\p{L})|(?<!\p{L})þetta\s+verkefni(?!\p{L})|(?<!\p{L})í\s+verkefninu(?!\p{L})/iu;

const QUALIFIERS: Array<{ qualifier: StateQualifier; patterns: RegExp[] }> = [
  { qualifier: 'overdue', patterns: [/\boverdue\b/i, /(?<!\p{L})of\s*seint(?!\p{L})/iu, /(?<!\p{L})seink\p{L}*/iu] },
  {
    qualifier: 'cancelled',
    patterns: [/\bcancell?ed\b/i, /(?<!\p{L})afþakka\p{L}*/iu, /(?<!\p{L})hætt\p{L}*\s+við(?!\p{L})/iu],
  },
  { qualifier: 'completed', patterns: [/\bcompleted?\b/i, /\bdone\b/i, /(?<!\p{L})lokið(?!\p{L})/iu, /(?<!\p{L})klára\p{L}*/iu] },
  { qualifier: 'active', patterns: [/\bactive\b/i, /\brunning\b/i, /(?<!\p{L})virk\p{L}*/iu, /(?<!\p{L})í\s+gangi(?!\p{L})/iu] },
  { qualifier: 'pending', patterns: [/\bpending\b/i, /\bawaiting\b/i, /\bwaiting\b/i, /(?<!\p{L})bið\p{L}*/iu, /(?<!\p{L})óafgreidd\p{L}*/iu] },
  { qualifier: 'open', patterns: [/\bopen\b/i, /\bunfinished\b/i, /(?<!\p{L})opin\p{L}*/iu, /(?<!\p{L})ó\s*lokið(?!\p{L})/iu] },
];

/** Absence of a record — not absence of a PROBLEM ("no problem"). */
const ABSENCE: RegExp =
  /\b(?:no|none|not\s+any|nothing|zero)\b|\b(?:there|it)\s+(?:is|are)\s+(?:no|none)\b|(?:do(?:es)?\s+not|don't|doesn't|didn't)\s+(?:have|see|find|show)\b|\b(?:have|has|had)\s+no\b|\b(?:is|are)\s+not\s+any\b|(?<!\p{L})(?:ekkert|ekkerts|engin|enginn|engar|engir|engum|engri|enga|engan)(?!\p{L})|(?<!\p{L})(?:ekki|ekki\s+eru|ekki\s+er)\s+(?:nein|neinn|neinar|neinir|neitt)(?!\p{L})|(?<!\p{L})(?:get|getur|getum)\s+ekki\s+(?:fundið|séð)(?!\p{L})|(?<!\p{L})eru\s+engar(?!\p{L})|(?<!\p{L})er\s+ekkert(?!\p{L})|\b(?:is|are|am)\s+not\s+(?:actively\s+)?(?:watching|monitoring|tracking)\b|(?<!\p{L})(?:fylgist|fylgjast)\s+ekki(?!\p{L})|(?<!\p{L})er\s+ekki\s+að\s+fylgjast(?!\p{L})/iu;

/** A hedged statement is not a definitive absence claim. */
const UNCERTAIN: RegExp =
  /\b(?:not\s+sure|can't\s+confirm|cannot\s+confirm|could\s+not\s+confirm|don't\s+know|do\s+not\s+know|unable\s+to\s+confirm|might\s+not|may\s+not)\b|(?<!\p{L})(?:veit\s+ekki|get\s+ekki\s+staðfest|óvíst|kannski|ekki\s+víst)(?!\p{L})/iu;

function sentences(text: string): string[] {
  return String(text ?? '')
    .split(/(?<=[.!?])\s+|\n+/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isDefinitional(text: string): boolean {
  return DEFINITIONAL.some((p) => p.test(text));
}

function isQuestionSentence(sentence: string): boolean {
  return /\?/.test(sentence) || QUESTION_STEM.test(sentence);
}

function qualifierOf(text: string): StateQualifier {
  for (const { qualifier, patterns } of QUALIFIERS) {
    if (patterns.some((p) => p.test(text))) return qualifier;
  }
  return 'any';
}

/**
 * Every current-state question in the message, in the order the domains first
 * appear. Empty for general conversation, definitions, analysis and history.
 */
export function detectStateQuestions(message: string): StateQuestion[] {
  const full = String(message ?? '');
  if (!full.trim()) return [];
  if (isDefinitional(full) && !/\?/.test(full)) return [];

  const ordered: StateDomain[] = ['commitments', 'tasks', 'proposals'];
  const found: StateQuestion[] = [];
  let searchFrom = 0;

  for (let i = 0; i < ordered.length; i += 1) {
    const domain = ordered[i];
    // The earliest occurrence of this domain that sits in a question sentence.
    let best: { index: number; matchedText: string; sentence: string } | null = null;
    for (const sentence of sentences(full)) {
      if (!isQuestionSentence(sentence)) continue;
      if (isDefinitional(sentence)) continue;
      const pattern = DOMAIN_PATTERNS[domain].find((p) => p.test(sentence));
      if (!pattern) continue;
      const match = pattern.exec(sentence);
      if (!match) continue;
      const offset = full.indexOf(sentence, searchFrom);
      const index = (offset >= 0 ? offset : 0) + (match.index ?? 0);
      if (!best || index < best.index) best = { index, matchedText: sentence, sentence };
    }
    if (!best) continue;
    // One domain per branch of the message: a later domain mention is a separate
    // compound question only when it has its own question sentence.
    const qualifier = qualifierOf(best.sentence);
    const projectScoped = PROJECT_SCOPE.test(best.sentence) || PROJECT_SCOPE.test(full);
    if (domain === 'commitments') {
      // "Missions or watches?" is TWO questions with the same qualifier; each is
      // scoped to its own noun so one family's records never answer the other.
      for (const kind of commitmentKindsIn(best.sentence)) {
        if (
          !found.some(
            (f) =>
              f.domain === 'commitments' &&
              f.kind === kind &&
              f.matchedText === best!.matchedText,
          )
        ) {
          found.push({ domain, kind, qualifier, projectScoped, matchedText: best.matchedText });
        }
      }
    } else {
      found.push({ domain, qualifier, projectScoped, matchedText: best.matchedText });
    }
    searchFrom = best.index + best.matchedText.length;
  }

  return found;
}

/**
 * The absence claim in the answer that the application's read contradicts, or
 * `null` when the answer is truthful, hedged, or about a different family.
 *
 * `evidence === null` means the turn never obtained a usable read — absence is
 * then UNPROVEN, not confirmed, which is the safe direction.
 */
export function detectStateAbsence(
  modelText: string,
  question: StateQuestion,
  evidence: StateEvidence | null,
): StateAbsenceFinding | null {
  const domain = question.domain;
  const namesDomain = (sentence: string): boolean =>
    domain === 'commitments'
      ? question.kind
        ? namesCommitmentKind(sentence, question.kind)
        : commitmentKindsIn(sentence).length > 0
      : DOMAIN_PATTERNS[domain].some((p) => p.test(sentence));
  const absenceSentence = sentences(modelText).find(
    (sentence) =>
      namesDomain(sentence) && ABSENCE.test(sentence) && !UNCERTAIN.test(sentence),
  );
  if (!absenceSentence) return null;

  const facts = (rows: StateFact[]): string =>
    rows
      .slice(0, 3)
      .map((r) => {
        const detail = r.detail ? ` (${r.detail})` : '';
        return `"${String(r.label).slice(0, 90)}" [${r.status}]${detail}`;
      })
      .join('; ');

  if (!evidence || !evidence.ok) {
    return {
      domain,
      kind: 'unread',
      facts: '',
      reason: evidence?.reason || 'the current records could not be read',
      scope: evidence?.scope ?? 'unknown',
    };
  }

  if (evidence.matches.length === 0) return null;
  const more = evidence.matches.length > 3 ? ` (+${evidence.matches.length - 3} more)` : '';
  return {
    domain,
    kind: 'present',
    facts: `${facts(evidence.matches)}${more}`,
    reason: `the ${domain} records on file`,
    scope: evidence.scope,
  };
}

/** The verified-state block injected into the prompt. Never invents a count. */
export function renderStateEvidenceForPrompt(evidence: StateEvidence): string {
  const scope =
    evidence.scope === 'project'
      ? 'current project'
      : evidence.scope === 'portfolio'
        ? 'all projects'
        : 'scope NOT established';

  // The FIRST body line is the one that must survive the ContextBundle's LOCAL
  // ceiling (one canonical_state line fits). It therefore carries the absence
  // RULE **and** a compact state summary together: if every later line is
  // trimmed, the model still cannot read a truncated block as "none". ("APP
  // STATE (read by the application NOW)" is the assertion marker the native
  // harness checks.)
  const lead = (compact: string) =>
    `APP STATE (read by the application NOW): ${scope}. Never claim absence unless stated here. ${compact}`;

  if (!evidence.ok) {
    return (
      '## Verified current state\n' +
      lead(`The current ${evidence.domain} records could NOT be read.`) +
      '\n' +
      `Scope: ${scope}.\n` +
      `The application could NOT read the current ${evidence.domain} records` +
      `${evidence.reason ? ` (${evidence.reason})` : ''}.\n` +
      (evidence.scope === 'unknown'
        ? 'The question says "this project" but no project is bound to this conversation. Do not name or use any project\'s records. Ask which project, or ask the user to open it, and say the records were not read.\n'
        : '') +
      'Do not say that any of these records exists or does not exist. Say the read failed, and ask a clear follow-up if the project is unclear.\n' +
      'This block is the application\'s own current state; model memory is not evidence.'
    );
  }

  const label = (rows: StateFact[]) =>
    rows
      .slice(0, 4)
      .map((r) => `"${String(r.label).slice(0, 90)}" [${r.status}]${r.detail ? ` (${r.detail})` : ''}`)
      .join('; ');
  const one = (rows: StateFact[]) =>
    rows.length === 1 ? `: "${String(rows[0].label).slice(0, 60)}"` : '';

  let compact: string;
  if (evidence.domain === 'commitments') {
    const wanted = evidence.kind ?? 'any';
    const count = (kind: 'mission' | 'watch' | 'reminder') =>
      evidence.matches.filter((r) => r.kind === kind);
    const name = { mission: 'Missions', watch: 'Watches', reminder: 'Reminders' } as const;
    // The LEAD line is the one canonical_state candidate most likely to survive
    // the bundle's ceiling, and a saved row must never lose its activation there.
    // The detailed per-family facts below carry it too; this is the guarantee
    // that a TRIMMED block still cannot read as armed.
    const statusText = (rows: StateFact[]): string => {
      if (rows.length === 0) return '';
      const counts = new Map<string, number>();
      for (const r of rows) counts.set(String(r.status), (counts.get(String(r.status)) ?? 0) + 1);
      return [...counts.entries()]
        .map(([status, n]) => (n === rows.length ? status : `${n}× ${status}`))
        .join(' / ')
        .slice(0, 90);
    };
    if (wanted === 'any') {
      const status = statusText(evidence.matches);
      compact =
        `Missions ${count('mission').length}, Watches ${count('watch').length}, ` +
        `Reminders ${count('reminder').length}${status ? ` — ${status}` : ''}.`;
    } else {
      const rows = count(wanted);
      const status = statusText(rows);
      compact = rows.length
        ? `${name[wanted]} (${rows.length})${one(rows)}${status ? ` — ${status}` : ''}.`
        : `${name[wanted]}: none in this scope.`;
    }
  } else if (evidence.domain === 'tasks') {
    compact = evidence.matches.length
      ? `Tasks (${evidence.matches.length} matching${evidence.total ? ` of ${evidence.total}` : ''})${one(evidence.matches)}.`
      : `Tasks: none matching (${evidence.total} total in this scope).`;
  } else {
    compact = evidence.matches.length
      ? `Pending approvals (${evidence.matches.length})${one(evidence.matches)}.`
      : 'Pending approvals: none in this scope.';
  }

  const lines: string[] = ['## Verified current state', lead(compact), `Scope: ${scope}.`];

  if (evidence.domain === 'commitments') {
    const wanted = evidence.kind ?? 'any';
    const emit = (kind: 'mission' | 'watch' | 'reminder', name: string) => {
      if (wanted !== 'any' && wanted !== kind) return;
      const rows = evidence.matches.filter((r) => r.kind === kind);
      lines.push(
        rows.length
          ? `${name} (${rows.length}): ${label(rows)}.`
          : `${name}: none in this scope with the status asked about.`,
      );
    };
    emit('mission', 'Missions');
    emit('watch', 'Watches');
    emit('reminder', 'Reminders');
  } else if (evidence.domain === 'tasks') {
    lines.push(
      evidence.matches.length
        ? `Tasks (${evidence.matches.length} matching, ${evidence.total} total): ${label(evidence.matches)}.`
        : `Tasks: none matching (${evidence.total} total in this scope).`,
    );
  } else {
    lines.push(
      evidence.matches.length
        ? `Pending approvals (${evidence.matches.length}): ${label(evidence.matches)}.`
        : 'Pending approvals: none in this scope.',
    );
  }

  lines.push(
    'This is what the application records NOW. Answer existence questions from this block. ' +
      'Never say a record does not exist unless this block, or a successful list tool result, says it does not. ' +
      'If a cancelled or completed record is listed, never describe it as active. ' +
      (evidence.domain === 'commitments'
        ? 'A saved commitment is NOT proof that proactive monitoring is running: never call a row armed, actively watching, or certain to notify unless its state here says it is monitoring. Model memory is not evidence.'
        : 'Model memory is not evidence.'),
  );
  return lines.join('\n');
}
