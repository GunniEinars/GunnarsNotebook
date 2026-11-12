/**
 * PROGRESSIVE COMMUNICATION SEARCH — the assistant's retrieval strategy.
 *
 * THE FAILURE THIS EXISTS TO FIX (live, 2026-09)
 *
 * Gunnar asked: "Hekla Birna sendi mér email varðandi m-húsið og brunahólfun
 * í kjallara. Hvað þarf ég að vita?" The email existed, was in the Inbox, and
 * was never found. Three independent defects, all reproduced against the real
 * mailbox before this module was written:
 *
 *   1. ONE SHOT. The old search ran exactly one criteria set over one window and
 *      reported "nothing matched". A failed search ended the turn.
 *   2. FLATTENED CLUES. Person + project + topic arrived as one text string, and
 *      the reader requires EVERY word to be present. The mail says "M-hús", the
 *      user says "m-húsið" — one absent word and the search is empty even though
 *      every other term is there.
 *   3. A 90-DAY DEFAULT WINDOW. The mail was 126 days old. Nothing ever looked
 *      back far enough and called the empty result complete.
 *
 * HOW IT SEARCHES NOW — deterministic first, every step bounded:
 *
 *   1. Resolve the person against the canonical contact record and the observed
 *      sender identities (an exact email beats any name text).
 *   2. Resolve the project from an explicit id, a remembered alias, or the
 *      canonical name/number/abbreviation engine — including the Icelandic
 *      definite-article fold, so "m-húsið" is understood.
 *   3. Search the LEDGER first, with each clue as its own criteria (never
 *      flattened), and merge.
 *   4. If that is not enough, walk the PROVIDER: window tiers from a date hint
 *      out to a bounded deep lookback, and passes from most specific
 *      (person+topic) to broadest (topic alone, then the whole mailbox scope
 *      with subfolders and archive).
 *   5. Rank every candidate locally — person, project, topic, date proximity,
 *      thread — with the reasons attached, so the MODEL chooses among a
 *      shortlist and the APPLICATION owns how far it looked.
 *   6. Ingest what was found through the ONE exactly-once path and read the
 *      canonical rows back.
 *
 * WHAT IT REPORTS (and why the model is not asked to infer it)
 *
 * `providerReadOk`, `complete`, `incompleteReason`, `pages`, `scanned`, the
 * window and the folders walked. "I found nothing" is only ever said over a
 * search that can honestly claim coverage; a failed read is a failed read.
 */

import { ipc } from '../ipc';
import { appLog, appWarn } from '../../store/useLogStore';
import { fetchInboxBatch, type InboxMessage } from '../inboxWatcher';
import { ingestInboxMessages } from '../communications/sync';
import type { InboxBatchResult, IngestResult } from '../communications/sync';
import { parseStoredAnalysis } from '../communications/types';
import { encodeEvidenceValue } from '../evidence/serialize';
import {
  collectParticipantTokens,
  matchAllTextToProjects,
  normalizeText,
  projectCodeToken,
  projectTokens,
  type ProjectRef,
} from '../projectTextMatch';
import { contentTokens, stemToken } from '../communications/candidateRanking';
import type { Communication } from '../bindings';
import type { AssistantAlias } from '../bindings';
import {
  resolvePersonIdentity,
  personSearchKeys,
  type ContactLike,
  type ObservedSenderLike,
  type PersonIdentityResult,
} from './identity';
import {
  aliasKeyFor,
  aliasesMentionedIn,
  loadProjectAliases,
  rememberAlias,
  shouldLearnObservedAlias,
  textMentionsAliasKey,
} from './projectAliases';
import { blockMutationForProjectId } from '../projectAuthority';

/** How far back a search reaches without a date hint, in widening tiers. */
export const LOOKBACK_TIERS_DAYS = [90, 365, 730] as const;

/**
 * The reader's per-call page size and page budget for ONE pass. Three pages of
 * 40 is a bounded cost and still far more mail than a ranked shortlist needs.
 */
export const SEARCH_PAGE_SIZE = 40;
export const MAX_PAGES_PER_PASS = 3;
/** The provider reader's own enumeration bound during a search (it reads bodies). */
export const SEARCH_MAX_SCAN = 12000;
/** Ceiling on messages a single progressive search will ingest. */
export const MAX_PROVIDER_MESSAGES = 80;
/**
 * Ceiling on provider passes (each pass is a COM walk). Sized so a normal
 * three-window plan (up to 8 passes per window) runs IN FULL: at 12, a
 * person+topic search stopped before the 730-day tier and the archive scope and
 * still reported itself complete. The wall-clock budget below is the real bound;
 * reaching either is reported as an incomplete search, never as an absence.
 */
export const MAX_PROVIDER_PASSES = 24;
/**
 * A total wall-clock budget for provider walking. Each pass is a COM
 * enumeration and the widest tiers read the whole mailbox; without a ceiling,
 * a full pass plan could hold a chat turn for many minutes. Reaching it is
 * REPORTED, never silent — the coverage note says the search stopped early.
 */
export const SEARCH_TIME_BUDGET_MS = 150_000;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** Structured clues. Deliberately SEPARATE fields — never one string. */
export interface CommunicationSearchClues {
  /** A person's name or address as the user wrote it. */
  person?: string;
  /** What the correspondence is about ("brunahólfun í kjallara"). */
  topic?: string;
  /** Legacy free text; treated as an additional topic for matching. */
  text?: string;
  subject?: string;
  /** A project id, when the caller already knows which project it means. */
  projectId?: string;
  /** A shorthand the user typed ("m-húsið") — resolved, never guessed. */
  projectAlias?: string;
  /** A register reference ("RFI-031") — a hint, not a filter. */
  entityRef?: string;
  threadId?: string;
  /** An approximate date the user gave ("sent 20.5.2026"). */
  dateHintMs?: number;
  sinceMs?: number;
  untilMs?: number;
  limit?: number;
  /** Skip the ledger and go straight to the provider (rare, explicit). */
  forceProvider?: boolean;
  /**
   * Whether provider messages may be written to the local communications
   * ledger. A READ-ONLY turn must not create durable rows just because it looked
   * at the mailbox: the live G9 second turn stored 57 messages while the reply
   * said "Nothing was changed". Default true for the explicit email/update
   * paths; the executor passes false when the turn has no write authority.
   */
  persist?: boolean;
  /** Test seams. */
  fetchBatch?: (request: Parameters<typeof fetchInboxBatch>[0]) => Promise<InboxBatchResult>;
  ingest?: (messages: InboxMessage[]) => Promise<IngestResult>;
  now?: number;
}

export interface ProviderCoverage {
  /** Did the provider answer at all? A failure is never "no matches". */
  providerRead: boolean;
  /** Did the widest attempted walk reach its window floor with no remainder? */
  complete: boolean;
  /** Why it stopped short, when it did. */
  incompleteReason: string;
  pages: number;
  itemsScanned: number;
  window: { sinceMs: number; untilMs: number };
  windowLabel: string;
  foldersWalked: string[];
}

export interface RankedCommunication {
  communication: Communication;
  score: number;
  /** Why it was offered — inspectable, never model prose. */
  reasons: string[];
  personMatch: 'email-exact' | 'name-exact' | 'name-token' | 'participant' | 'none';
  projectMatch: 'number' | 'name' | 'participant' | 'abbreviation' | 'entity' | 'contact' | 'token' | 'none';
  /** The project's NAME when the row names one; otherwise the undecided label. */
  projectLabel: string;
}

export interface CommunicationSearchOutcome {
  ok: boolean;
  reason: string;
  /** The ranked shortlist, newest evidence first by score. */
  candidates: RankedCommunication[];
  /** How many the LEDGER alone produced (before any provider read). */
  ledgerMatches: number;
  /** How many the PROVIDER returned this search. */
  providerMatches: number;
  created: number;
  alreadyKnown: number;
  /**
   * True when the provider messages this search found were written to the local
   * ledger. False means the results are PROVISIONAL (`provider:` ids) and can be
   * read but not cited until an authorized save.
   */
  persisted: boolean;
  coverage: ProviderCoverage;
  /**
   * Enough for the model to reason from, as a DECISION rather than a hope: at
   * least one candidate carries a strong person/project/topic signal.
   */
  sufficientEvidence: boolean;
  /** Every strategy attempted, in order — the search's own audit trail. */
  strategies: string[];
  /** The person, when one was resolved — so the answer can name them safely. */
  resolvedPerson?: {
    name: string;
    email: string;
    contactId?: string;
    projectIds: string[];
    evidence: string;
  };
  /** The project(s) the clues point at, with how. */
  resolvedProjects: Array<{ id: string; name: string; via: string }>;
  /** What the caller should do when this was not enough. */
  nextStepHint: string;
}

const EMPTY_COVERAGE: ProviderCoverage = {
  providerRead: false,
  complete: false,
  incompleteReason: '',
  pages: 0,
  itemsScanned: 0,
  window: { sinceMs: 0, untilMs: 0 },
  windowLabel: 'no provider read',
  foldersWalked: [],
};

/** Below this the shortlist is a guess; the model is told so. */
export const SUFFICIENT_SCORE = 60;

// ── Signal weights — the ranking's one table ─────────────────────────────────

export const COMMUNICATION_SIGNAL_WEIGHTS = {
  /** The sender's address IS the resolved person's address. */
  emailExact: 100,
  /** The sender's full name matches the resolved person's name. */
  personNameExact: 60,
  /** Every token of the query appears in the sender's name. */
  personNameToken: 35,
  /** The person appears in the participant list (CC). */
  participant: 22,
  /** The project is named by its number or full name in the message. */
  projectIdentified: 45,
  /** The project's own client/consultant/supplier is named in the message. */
  projectParticipant: 42,
  /** The project is named by an abbreviation its own name supports. */
  projectAbbreviation: 38,
  /** A register reference resolved to a row on this project. */
  entityOnProject: 40,
  /** The remembered alias text appears in the message. */
  aliasText: 30,
  /** The sender already corresponds on this project (weak signal). */
  projectContact: 16,
  /** A distinctive word of the project name appears (weakest project signal). */
  projectToken: 10,
  /** The thread the caller named. */
  thread: 30,
  /** Per shared content token with the topic, in the subject. */
  topicSubjectToken: 10,
  /** Per shared content token with the topic, in the body. */
  topicBodyToken: 5,
  /** Cap on the topic contribution, so a long message cannot outrank a person. */
  topicCap: 30,
  /** Within ~36 hours of a stated date hint. */
  dateNear: 20,
  /** Within a week of a stated date hint. */
  dateWithinWeek: 10,
} as const;

// ── World loading ────────────────────────────────────────────────────────────

export interface AssistantWorld {
  projects: ProjectRef[];
  contacts: ContactLike[];
  observed: ObservedSenderLike[];
  aliases: AssistantAlias[];
}

/** Parse the projects JSON array on a contact row, tolerating legacy shapes. */
export function contactProjectIds(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    return [];
  }
}

/**
 * Everything the retrieval layer resolves against, loaded once per search.
 *
 * Observed identities come from the communications ledger and the Email
 * Register — both are canonical rows the app already keeps, so no new store is
 * introduced to remember that `hekla@example.is` is Hekla.
 */
export async function loadAssistantWorld(): Promise<AssistantWorld> {
  let projects: ProjectRef[] = [];
  try {
    const rows = (await ipc.project.list()) ?? [];
    projects = rows.map((p: any) => ({ id: String(p.id), name: String(p.name ?? ''), projectNr: String(p.projectNr ?? '') }));
  } catch (e) {
    appWarn('[Assistant]', 'Could not list projects for search', { error: String(e) });
  }

  let contacts: ContactLike[] = [];
  try {
    const rows = (await ipc.contact.list()) ?? [];
    contacts = rows
      .filter((c: any) => String(c.name ?? '').trim())
      .map((c: any) => ({
        id: String(c.id),
        name: String(c.name ?? ''),
        email: String(c.email ?? ''),
        company: String(c.company ?? ''),
        isInternal: !!c.isInternal,
        projectIds: contactProjectIds(String(c.projects ?? '[]')),
      }));
  } catch (e) {
    appWarn('[Assistant]', 'Could not list contacts for search', { error: String(e) });
  }

  const observedMap = new Map<string, ObservedSenderLike>();
  const noteSender = (name: string, email: string, projectId?: string | null) => {
    const n = String(name ?? '').trim();
    const e = String(email ?? '').trim();
    if (!n && !e) return;
    const key = (e || n).toLowerCase();
    const existing = observedMap.get(key) ?? { name: n, email: e, projectIds: [], count: 0 };
    if (!existing.name && n) existing.name = n;
    if (!existing.email && e) existing.email = e;
    existing.count = (existing.count ?? 0) + 1;
    if (projectId && !existing.projectIds.includes(projectId)) existing.projectIds.push(projectId);
  };
  try {
    const rows = (await ipc.communication.list(undefined, undefined, undefined, undefined, 200)) ?? [];
    for (const row of rows) noteSender(row.senderName, row.senderEmail, row.projectId);
  } catch {
    /* the ledger is an enhancement here; contacts still answer */
  }
  try {
    const rows = (await ipc.emailIntel.list()) ?? [];
    for (const row of rows as any[]) noteSender(row.senderName, row.senderEmail, row.projectId);
  } catch {
    /* same */
  }

  const aliases = await loadProjectAliases();

  // Participant tokens from canonical contacts and OBSERVED senders, so a mail
  // that names Krones/JTV/Ölgerðin rather than the project code still resolves
  // to the project. Matched only when exactly one project claims the token.
  const companyByProject = new Map<string, string[]>();
  const emailByProject = new Map<string, string[]>();
  for (const contact of contacts) {
    for (const projectId of contact.projectIds) {
      // Company + address only — a person's name is not a participant token.
      if (contact.company) {
        const list = companyByProject.get(projectId) ?? [];
        list.push(contact.company);
        companyByProject.set(projectId, list);
      }
      if (contact.email) {
        const list = emailByProject.get(projectId) ?? [];
        list.push(contact.email);
        emailByProject.set(projectId, list);
      }
    }
  }
  for (const observed of observedMap.values()) {
    for (const projectId of observed.projectIds) {
      if (!observed.email) continue;
      const list = emailByProject.get(projectId) ?? [];
      list.push(observed.email);
      emailByProject.set(projectId, list);
    }
  }
  projects = projects.map((project) => ({
    ...project,
    participantTokens: collectParticipantTokens({
      companies: companyByProject.get(project.id) ?? [],
      emails: emailByProject.get(project.id) ?? [],
    }),
  }));

  return { projects, contacts, observed: [...observedMap.values()], aliases };
}

// ── Clue → resolution ────────────────────────────────────────────────────────

export interface ResolvedClues {
  personQuery?: string;
  identity?: PersonIdentityResult;
  personKeys: string[];
  projectId?: string;
  projectVia?: string;
  /** Register references the caller named, when they resolve to a real row. */
  entity?: { type: string; id: string; label: string; projectId?: string };
}

/** The concatenated clue text used for project/alias resolution. */
function clueText(clues: CommunicationSearchClues): string {
  return [clues.projectAlias, clues.subject, clues.topic, clues.text].filter(Boolean).join(' ');
}

/**
 * Resolve the project the clues point at, in the release's order: explicit id →
 * remembered alias → canonical number/name/abbreviation engine. Nothing here
 * guesses: two candidates is "ambiguous", and the caller is told.
 */
export function resolveClueProject(
  clues: CommunicationSearchClues,
  world: AssistantWorld,
): Array<{ id: string; name: string; via: string }> {
  const out: Array<{ id: string; name: string; via: string }> = [];
  const nameOf = (id: string) => world.projects.find((p) => p.id === id)?.name ?? id;

  if (clues.projectId) {
    out.push({ id: clues.projectId, name: nameOf(clues.projectId), via: 'named in the request' });
    return out;
  }

  const aliasText = [clues.projectAlias, clues.subject].filter(Boolean).join(' ');
  if (aliasText) {
    for (const alias of aliasesMentionedIn(aliasText, world.aliases)) {
      if (!out.some((p) => p.id === alias.projectId)) {
        out.push({ id: alias.projectId, name: nameOf(alias.projectId), via: `alias "${alias.alias}"` });
      }
    }
  }

  const text = clueText(clues);
  if (text) {
    const candidates = matchAllTextToProjects(text, '', '', '', world.projects);
    for (const c of candidates) {
      if (c.tier === 'token' || c.tier === 'contact') continue; // never an identification
      if (!out.some((p) => p.id === c.projectId)) {
        out.push({ id: c.projectId, name: c.projectName, via: `${c.matchedOn} (${c.tier})` });
      }
    }
  }

  return out;
}

/**
 * A register reference ("RFI-031") as a matching LABEL — never a row claim.
 *
 * The reference is matched as text (in the ledger and in ranking). Resolving it
 * to an actual row needs IPC, and the turn-level `entityPreflight` already does
 * that for the user's own message; doing it again here would either duplicate
 * that work or pretend to an authority this module does not have. What the clue
 * must NOT do is nothing — that was the review finding.
 */
export function parseEntityRef(raw: string): { type: string; id: string; label: string } | null {
  const text = String(raw ?? '').trim();
  if (!text || text.length > 40) return null;
  const prefix = /^(rfi|fyrirspurn|change[\s-]?order|\bco\b|risk|áhætta|submittal|transmittal|deliverable|afurð)/i.exec(text);
  const typeMap: Record<string, string> = {
    rfi: 'rfi',
    fyrirspurn: 'rfi',
    co: 'change_order',
    risk: 'risk',
    áhætta: 'risk',
    submittal: 'submittal',
    transmittal: 'transmittal',
    deliverable: 'deliverable',
    afurð: 'deliverable',
  };
  const key = prefix ? prefix[1].toLowerCase().replace(/[\s-]/g, '') : '';
  const type = key === 'changeorder' ? 'change_order' : typeMap[key] ?? '';
  return { type, id: '', label: text };
}

export function resolveClues(clues: CommunicationSearchClues, world: AssistantWorld): ResolvedClues {
  const personQuery = String(clues.person ?? '').trim() || undefined;
  const identity = personQuery
    ? resolvePersonIdentity(personQuery, world.contacts, world.observed)
    : undefined;
  const keys = personQuery ? personSearchKeys(personQuery, identity as PersonIdentityResult) : [];
  const projects = resolveClueProject(clues, world);
  return {
    personQuery,
    identity,
    personKeys: keys.filter(Boolean),
    projectId: projects.length === 1 ? projects[0].id : undefined,
    projectVia: projects.length === 1 ? projects[0].via : undefined,
    entity: clues.entityRef ? (parseEntityRef(String(clues.entityRef)) ?? undefined) : undefined,
  };
}

// ── Ranking (pure) ───────────────────────────────────────────────────────────

export interface RankContext {
  identity?: PersonIdentityResult;
  personQuery?: string;
  projectId?: string;
  projectName?: string;
  projectNr?: string;
  aliasKeys: string[];
  topic?: string;
  dateHintMs?: number;
  threadId?: string;
  entity?: { type: string; id: string; label: string };
  /** id → name, so a row's project renders as a name, never a bare id. */
  projectNames?: Map<string, string>;
}

/**
 * Does a message token match a topic token?
 *
 * Two different jobs, two different rules — deliberately:
 *
 *   • `candidateRanking.stemToken` (5 chars) is tuned for finding the ROW a
 *     message is about, where recall matters and a slightly loose match still
 *     points at a real register row.
 *   • Topic RANKING between messages needs precision. With the 5-char stem,
 *     "brunahólfun" and "brunaskýrsla" collapse to the same "bruna", and the
 *     Brunaskýrsla mail — which has three "bruna…" words in its subject — would
 *     outrank the mail the user actually asked about. Verified against the
 *     fixture before this rule existed.
 *
 * So: exact, or an inflection-grade prefix shared by at least six characters
 * ("kjallara"/"kjallarans" yes; "bruna…"/"bruna…" no). A miss only means the
 * topic contributes fewer points — the person and project signals still rank.
 */
export function topicTokenMatches(a: string, b: string): boolean {
  if (a === b) return true;
  const min = Math.min(a.length, b.length);
  if (min < 6) return false;
  return a.slice(0, 6) === b.slice(0, 6);
}

/** Shared content tokens between the topic and a text. */
function topicOverlap(topicTokens: string[], text: string): number {
  if (topicTokens.length === 0) return 0;
  let hits = 0;
  for (const token of contentTokens(text)) {
    if (topicTokens.some((t) => topicTokenMatches(token, t))) hits += 1;
  }
  return hits;
}

/**
 * Rank candidate communications against the resolved clues.
 *
 * Pure and deterministic, so the ordering a test asserts is the ordering the
 * user gets. Every point has a named reason attached; an unexplained score
 * would be exactly the magic the release forbids.
 */
export function rankCommunications(
  rows: Communication[],
  context: RankContext,
  limit = 25,
): RankedCommunication[] {
  const w = COMMUNICATION_SIGNAL_WEIGHTS;
  const topicTokens = contentTokens(context.topic ?? '');
  const identity = context.identity?.state === 'resolved' ? context.identity.person : undefined;
  const personTokens = contentTokens(context.personQuery ?? '').map(stemToken);
  const ranked: RankedCommunication[] = [];

  for (const row of rows) {
    let score = 0;
    const reasons: string[] = [];
    let personMatch: RankedCommunication['personMatch'] = 'none';
    let projectMatch: RankedCommunication['projectMatch'] = 'none';

    // ── Person ──────────────────────────────────────────────────────────────
    const senderEmail = String(row.senderEmail ?? '').trim().toLowerCase();
    const senderName = String(row.senderName ?? '').trim();
    if (identity?.email && senderEmail && senderEmail === identity.email.toLowerCase()) {
      score += w.emailExact;
      personMatch = 'email-exact';
      reasons.push(`from ${identity.name} (exact address)`);
    } else if (identity?.name && senderName && senderName.toLowerCase() === identity.name.toLowerCase()) {
      score += w.personNameExact;
      personMatch = 'name-exact';
      reasons.push(`from ${identity.name}`);
    } else if (personTokens.length > 0 && senderName) {
      const senderTokens = new Set(contentTokens(senderName).map(stemToken));
      if (personTokens.every((t) => senderTokens.has(t))) {
        score += w.personNameToken;
        personMatch = 'name-token';
        reasons.push(`sender name matches "${context.personQuery}"`);
      }
    }
    if (personMatch === 'none' && (identity || personTokens.length > 0)) {
      // The person may be CC'd rather than the sender — a real signal, weaker.
      const participants = String(row.participants ?? '').toLowerCase();
      const needle = (identity?.email || context.personQuery || '').toLowerCase();
      if (needle.length >= 3 && participants.includes(needle)) {
        score += w.participant;
        personMatch = 'participant';
        reasons.push(`"${context.personQuery ?? needle}" is on this message`);
      }
    }

    // ── Project ─────────────────────────────────────────────────────────────
    const project: ProjectRef | undefined = context.projectId
      ? { id: context.projectId, name: context.projectName ?? '', projectNr: context.projectNr }
      : undefined;
    if (project) {
      const matches = matchAllTextToProjects(row.subject, row.bodyText, row.senderEmail, row.senderName, [project]);
      const best = matches[0];
      if (best) {
        if (best.tier === 'number' || best.tier === 'name') {
          score += w.projectIdentified;
          projectMatch = best.tier;
          reasons.push(best.matchedOn);
        } else if (best.tier === 'participant') {
          score += w.projectParticipant;
          projectMatch = 'participant';
          reasons.push(best.matchedOn);
        } else if (best.tier === 'abbreviation') {
          score += w.projectAbbreviation;
          projectMatch = 'abbreviation';
          reasons.push(best.matchedOn);
        } else if (best.tier === 'contact') {
          score += w.projectContact;
          projectMatch = 'contact';
          reasons.push(best.matchedOn);
        } else {
          score += w.projectToken;
          projectMatch = 'token';
          reasons.push(best.matchedOn);
        }
      }
      // A remembered alias the message literally uses (beyond what the caller's
      // own clues matched): the mail says "G9", the project is G9's.
      for (const key of context.aliasKeys) {
        if (key.length >= 4 && squash(row.subject).includes(key)) {
          score += w.aliasText;
          reasons.push('a known alias for this project appears in the subject');
          break;
        }
      }
    }
    if (row.projectId && context.projectId && row.projectId === context.projectId && projectMatch === 'none') {
      // The ledger row is ALREADY filed on this project — evidence, not a guess.
      score += w.projectIdentified;
      projectMatch = 'name';
      reasons.push('already filed on this project');
    }

    // ── Entity reference ────────────────────────────────────────────────────
    if (context.entity?.label) {
      const hay = squash(`${row.subject} ${row.bodyText}`);
      if (hay.includes(squash(context.entity.label))) {
        score += w.entityOnProject;
        reasons.push(`names ${context.entity.label}`);
      }
    }

    // ── Thread ──────────────────────────────────────────────────────────────
    if (context.threadId && row.threadId && row.threadId === context.threadId) {
      score += w.thread;
      reasons.push('continues the thread under discussion');
    }

    // ── Topic ───────────────────────────────────────────────────────────────
    if (topicTokens.length > 0) {
      const subjectHits = topicOverlap(topicTokens, `${row.subject}`);
      const bodyHits = topicOverlap(topicTokens, String(row.bodyText ?? '').slice(0, 1600));
      const topicScore = Math.min(
        w.topicCap,
        subjectHits * w.topicSubjectToken + bodyHits * w.topicBodyToken,
      );
      if (topicScore > 0) {
        score += topicScore;
        if (subjectHits > 0) reasons.push('the subject is about it');
        else reasons.push('the message text is about it');
      }
    }

    // ── Date proximity (a HINT, never a filter) ─────────────────────────────
    if (context.dateHintMs) {
      const delta = Math.abs(Number(row.timestamp) - context.dateHintMs);
      if (delta <= 36 * HOUR_MS) {
        score += w.dateNear;
        reasons.push('dated around when you said');
      } else if (delta <= 7 * DAY_MS) {
        score += w.dateWithinWeek;
        reasons.push('dated within a week of when you said');
      }
    }

    if (score <= 0) continue;
    const named = row.projectId ? context.projectNames?.get(String(row.projectId)) : undefined;
    const projectLabel = row.projectId
      ? named || String(row.projectId)
      : row.associationState === 'trusted'
        ? ''
        : projectMatch !== 'none' && context.projectName
          ? // The message itself points at the project the search resolved, and
            // the ledger has simply not been through its association pass yet.
            // "PROJECT NOT DECIDED — ask the user" would be a false question.
            `${context.projectName} (association pending)`
          : 'PROJECT NOT DECIDED — needs the user to say which project';
    ranked.push({
      communication: row,
      score,
      reasons: [...new Set(reasons)].slice(0, 4),
      personMatch,
      projectMatch,
      projectLabel,
    });
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return Number(b.communication.timestamp) - Number(a.communication.timestamp);
  });
  return ranked.slice(0, limit);
}

/** Squash for alias/reference containment: separators and case carry no meaning. */
function squash(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\s\-_.,;:!?()[\]{}/\\"'|]+/g, '');
}

/**
 * Is the shortlist enough to answer from? A DECISION, stated as one, so the
 * model never has to guess whether its own search was complete.
 */
export function isSufficient(ranked: RankedCommunication[]): boolean {
  const top = ranked[0];
  if (!top) return false;
  if (top.score < SUFFICIENT_SCORE) return false;
  return top.personMatch !== 'none' || top.projectMatch !== 'none' || top.reasons.length >= 2;
}

// ── Ledger search ────────────────────────────────────────────────────────────

interface LedgerPass {
  label: string;
  criteria: {
    sender?: string;
    text?: string;
    subject?: string;
    projectId?: string;
    threadId?: string;
    sinceMs?: number;
    untilMs?: number;
  };
}

/**
 * The terms that identify ONE project inside a mailbox.
 *
 * A project is named in mail by its code ("G9"), its number ("98007013") or a
 * distinctive word of its name ("Ölgerðin") far more often than by the full
 * canonical name. These terms are read FROM the project row and are used only to
 * narrow a read; matching them is not an association. The local association
 * engine (`projectTextMatch`) still decides what a message is about, and a
 * search result is labelled "association pending" until that decision exists.
 */
export function projectSearchTerms(project: ProjectRef): Array<{ label: string; text: string }> {
  const out: Array<{ label: string; text: string }> = [];
  const seen = new Set<string>();
  const add = (label: string, text: string) => {
    const value = String(text ?? '').trim();
    const key = value.toLowerCase();
    if (!value || seen.has(key)) return;
    seen.add(key);
    out.push({ label, text: value });
  };
  add('project number', String(project.projectNr ?? '').trim());
  add('project code', projectCodeToken(project.name));
  for (const token of projectTokens(project.name)) add('project name word', token);
  // A client, consultant or supplier named in the project's own records. This is
  // how a Krones/JTV message is FOUND even when it never types the project code;
  // the association engine still decides what it is about.
  for (const token of project.participantTokens ?? []) add('project participant', token);
  // A project with no number, code or ≥4-char token still has its full name.
  if (out.length === 0) add('project name', normalizeText(project.name));
  return out;
}

/**
 * Build the ledger passes. Each clue is its OWN criterion — the whole point of
 * the release's clue separation. The engine ANDs criteria within one pass, so
 * flattening person + topic into `text` is exactly what broke the live search.
 */
export function buildLedgerPasses(
  clues: CommunicationSearchClues,
  resolved: ResolvedClues,
  project?: ProjectRef,
): LedgerPass[] {
  const passes: LedgerPass[] = [];
  const bound = (criteria: LedgerPass['criteria']) => ({
    ...criteria,
    ...(clues.sinceMs ? { sinceMs: clues.sinceMs } : {}),
    ...(clues.untilMs ? { untilMs: clues.untilMs } : {}),
  });

  for (const key of resolved.personKeys) {
    passes.push({ label: `ledger: from "${key}"`, criteria: bound({ sender: key }) });
  }
  if (clues.topic ?? clues.text) {
    passes.push({
      label: `ledger: text "${clues.topic ?? clues.text}"`,
      criteria: bound({ text: String(clues.topic ?? clues.text) }),
    });
  }
  if (clues.subject) {
    passes.push({ label: `ledger: subject "${clues.subject}"`, criteria: bound({ subject: clues.subject }) });
  }
  if (resolved.projectId) {
    passes.push({ label: 'ledger: project', criteria: bound({ projectId: resolved.projectId }) });
    // Rows ingested by an earlier search may still be `unresolved` (the live G9
    // case: 57 real messages stored with `project_id = NULL`). The exact project
    // filter cannot see them, so the record is also searched by the project's own
    // identifying terms and every hit is VETTED by the same association engine
    // before it is shown. This is discovery of existing evidence, not a
    // reclassification and not a new assignment.
    if (project) {
      for (const term of projectSearchTerms(project)) {
        passes.push({
          label: `ledger: ${term.label} "${term.text}"`,
          criteria: bound({ text: term.text }),
        });
      }
    }
  }
  if (clues.threadId) {
    passes.push({ label: 'ledger: thread', criteria: bound({ threadId: clues.threadId }) });
  }
  // A reference the caller named ("RFI-031") is worth a LEDGER pass: the row
  // that names it is on record even when the mailbox no longer holds it, and
  // the module advertises the clue as a strong signal.
  if (clues.entityRef) {
    passes.push({
      label: `ledger: reference "${clues.entityRef}"`,
      criteria: bound({ text: String(clues.entityRef) }),
    });
  }
  // A bare date range is still a question a PM asks ("what arrived last week?"),
  // and the RECORD can answer it without touching the mailbox. Only the ledger
  // is read on this pass — a bare range must never become a mailbox sweep.
  if (passes.length === 0 && (clues.sinceMs || clues.untilMs)) {
    passes.push({ label: 'ledger: date range', criteria: bound({}) });
  }
  return passes;
}

// ── Provider passes ──────────────────────────────────────────────────────────

interface ProviderPass {
  label: string;
  fromText?: string;
  searchText?: string;
  subjectText?: string;
  includeSubfolders?: boolean;
  includeArchive?: boolean;
}

/**
 * The window tiers, in order. A stated date hint is honoured FIRST and
 * approximately (±1 day, then ±7), because "Það var sent 20.5.2026" is a strong
 * clue and a fragile exact predicate is how a search misses by one timezone
 * hour. With no hint the tiers widen 90 → 365 → 730 days — the live failure was
 * a 126-day-old message, so any single 90-day default was guaranteed to miss it.
 */
export function buildProviderWindows(
  clues: CommunicationSearchClues,
  now: number,
): Array<{ sinceMs: number; untilMs: number; label: string }> {
  const out: Array<{ sinceMs: number; untilMs: number; label: string }> = [];
  const hint = Number(clues.dateHintMs) > 0 ? Number(clues.dateHintMs) : 0;
  if (hint) {
    out.push({ sinceMs: hint - DAY_MS, untilMs: hint + DAY_MS + DAY_MS - 1, label: 'around the date you gave (±1 day)' });
    out.push({ sinceMs: hint - 7 * DAY_MS, untilMs: hint + 7 * DAY_MS, label: 'around the date you gave (±1 week)' });
  }
  const until = Number(clues.untilMs) > 0 ? Number(clues.untilMs) : now;
  const floor = Number(clues.sinceMs) > 0 ? Number(clues.sinceMs) : 0;
  for (const days of LOOKBACK_TIERS_DAYS) {
    const since = Math.max(floor, until - days * DAY_MS);
    out.push({ sinceMs: since, untilMs: until, label: `the last ${days} days` });
  }
  // Dedupe identical windows (a hint inside a tier), keeping the first label.
  const seen = new Set<string>();
  return out.filter((w) => {
    const key = `${w.sinceMs}|${w.untilMs}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The passes within ONE window, most specific first. Every pass is bounded and
 * the caller stops widening as soon as the shortlist is strong — this is the
 * "broaden deterministically" half of the release, and it is the application's
 * decision, never the model's.
 */
export function buildProviderPasses(
  clues: CommunicationSearchClues,
  resolved: ResolvedClues,
  project?: ProjectRef,
): ProviderPass[] {
  const passes: ProviderPass[] = [];
  const person = resolved.personKeys[0];
  const topic = String(clues.topic ?? clues.text ?? '').trim();
  const alias = String(clues.projectAlias ?? '').trim();

  if (person && topic) passes.push({ label: `from "${person}" + text`, fromText: person, searchText: topic });
  if (person) passes.push({ label: `from "${person}"`, fromText: person });
  if (topic) passes.push({ label: `text "${topic}"`, searchText: topic });
  if (alias) passes.push({ label: `alias "${alias}"`, searchText: alias });
  if (topic) passes.push({ label: `subject "${topic}"`, subjectText: topic });
  if (clues.entityRef) passes.push({ label: `reference "${clues.entityRef}"`, searchText: clues.entityRef });

  // A project-scoped mail review names no topic — "read the last three weeks of
  // mail for G9" is a project and a window. Before this, that produced ZERO
  // provider passes (the live G9 turn reported "no criterion could narrow a
  // mailbox read"), even though the app had already resolved the project. The
  // project's own code/number/name words ARE the criterion.
  if (project) {
    const already = new Set(
      passes.map((p) => `${p.fromText ?? ''}|${p.searchText ?? ''}|${p.subjectText ?? ''}`.toLowerCase()),
    );
    for (const term of projectSearchTerms(project)) {
      const key = `|${term.text}|`.toLowerCase();
      if (already.has(key)) continue;
      already.add(key);
      passes.push({ label: `${term.label} "${term.text}"`, searchText: term.text });
    }
  }

  // The broadest scope: the same criteria again, but across Inbox subfolders
  // and any Archive — where a filed message actually lives. Only ever reached
  // when everything above found nothing, and never Junk/Deleted.
  const widened = passes.slice(0, 3).map((p) => ({
    ...p,
    label: `${p.label} (subfolders + archive)`,
    includeSubfolders: true,
    includeArchive: true,
  }));
  return [...passes, ...widened];
}

/**
 * Does a provider message name this project at all?
 *
 * Used ONLY as the local egress filter on a project-scoped search: a mailbox
 * walk with "G9" can return a digest or a forwarded thread that also discusses
 * another job. The message is kept when the SAME canonical engine that decides
 * associations finds a project signal (number, full name, code or a distinctive
 * name word). Contact-only evidence is excluded here: a sender who works on
 * several projects is not proof that THIS message is about this one, and an
 * unrelated message must not enter a project-scoped cloud request.
 */
function messageConcernsProject(
  message: Pick<InboxMessage, 'subject' | 'body' | 'senderEmail' | 'senderName'>,
  project: ProjectRef,
): boolean {
  const matches = matchAllTextToProjects(
    message.subject ?? '',
    message.body ?? '',
    message.senderEmail ?? '',
    message.senderName ?? '',
    [project],
  );
  return matches.some((m) => m.tier !== 'contact');
}

// ── The search itself ────────────────────────────────────────────────────────

interface ProviderRunState {
  messages: InboxMessage[];
  seen: Set<string>;
  pages: number;
  scanned: number;
  providerReadOk: boolean;
  anyComplete: boolean;
  lastComplete: boolean;
  incompleteReason: string;
  lastWindow: { sinceMs: number; untilMs: number; label: string };
  foldersWalked: string[];
}

async function runProviderPass(
  pass: ProviderPass,
  window: { sinceMs: number; untilMs: number; label: string },
  clues: CommunicationSearchClues,
  state: ProviderRunState,
  deadlineMs: number,
  project?: ProjectRef,
): Promise<{ added: number; complete: boolean; ok: boolean; reason: string }> {
  const fetchBatch = clues.fetchBatch ?? fetchInboxBatch;
  let cursorTimeMs = 0;
  let cursorEntryId = '';
  let added = 0;
  let complete = false;
  let ok = false;
  let reason = '';

  for (let page = 0; page < MAX_PAGES_PER_PASS; page++) {
    if (state.messages.length >= MAX_PROVIDER_MESSAGES) {
      reason = 'the search reached its own message ceiling';
      break;
    }
    // The turn's wall clock is checked BEFORE each reader call, not only
    // between passes: one page is a fresh PowerShell + COM process that can
    // enumerate thousands of items and read every body, so a pass started just
    // under the budget could otherwise overshoot it by minutes inside a
    // synchronous tool call.
    if (Date.now() > deadlineMs) {
      reason = 'the search reached its own time budget';
      break;
    }
    let batch: InboxBatchResult;
    try {
      batch = await fetchBatch({
        sinceMs: window.sinceMs,
        untilMs: window.untilMs,
        maxItems: SEARCH_PAGE_SIZE,
        cursorTimeMs,
        cursorEntryId,
        searchText: pass.searchText,
        fromText: pass.fromText,
        subjectText: pass.subjectText,
        maxScan: SEARCH_MAX_SCAN,
        includeSubfolders: pass.includeSubfolders,
        includeArchive: pass.includeArchive,
      });
    } catch (e) {
      reason = String(e);
      break;
    }
    if (!batch?.ok) {
      reason = batch?.reason ? String(batch.reason) : 'the mailbox reader did not answer';
      break;
    }
    ok = true;
    state.providerReadOk = true;
    state.pages += 1;
    state.scanned += Number(batch.scanned) || 0;
    if (batch.foldersWalked) {
      for (const f of batch.foldersWalked) {
        if (f && !state.foldersWalked.includes(f)) state.foldersWalked.push(f);
      }
    }
    state.lastWindow = window;

    const rows = (batch.messages ?? []).filter((m) => m && m.entryId);
    for (const m of rows) {
      if (state.seen.has(m.entryId)) continue;
      state.seen.add(m.entryId);
      // Project-scoped: an unrelated message is not evidence, and must not be
      // ingested under that project or enter the follow-up cloud request.
      if (project && !messageConcernsProject(m, project)) continue;
      state.messages.push(m);
      added += 1;
    }

    if (batch.complete) {
      complete = true;
      break;
    }
    if (batch.incomplete) {
      reason = 'the mailbox reader could not enumerate the whole window';
      break;
    }
    const nextTime = Number(batch.cursorTimeMs) || 0;
    const nextId = String(batch.cursorEntryId ?? '');
    if (!batch.truncated || (nextTime === cursorTimeMs && nextId === cursorEntryId)) {
      if (rows.length === 0) reason = 'the mailbox reader returned no page';
      break;
    }
    cursorTimeMs = nextTime;
    cursorEntryId = nextId;
  }

  state.anyComplete = state.anyComplete || complete;
  state.lastComplete = complete;
  if (!complete && !reason) {
    reason = `the walk stopped after ${MAX_PAGES_PER_PASS} page(s) with more to read`;
  }
  if (!ok && reason) state.incompleteReason = reason;
  return { added, complete, ok, reason };
}

/**
 * Read the canonical rows back out of the ledger by provider identity.
 *
 * Filtered BY the identities found, not by "newest 200 in the window": a search
 * over a 730-day window can find a message that sits below any plausible row
 * limit, and displaying a STORED message as "not yet on the record" (uncitable,
 * unopenable) is the "failure reads as an absence" defect in a new costume.
 */
async function readBackByExternalIds(ids: string[], window: { sinceMs: number; untilMs: number }): Promise<Communication[]> {
  if (ids.length === 0) return [];
  try {
    const rows =
      (await ipc.communication.search({
        sinceMs: window.sinceMs,
        untilMs: window.untilMs,
        externalIds: ids.slice(0, 200),
        limit: 200,
      })) ?? [];
    const wanted = new Set(ids);
    return rows.filter((r) => wanted.has(String(r.externalId)));
  } catch (e) {
    appWarn('[MailboxSearch]', 'The search found mail but its ledger rows could not be re-read', {
      error: String(e),
    });
    return [];
  }
}

/**
 * Run the progressive search.
 *
 * Bounded on every axis: passes, pages, messages, and the reader's own scan
 * bound. Nothing here mutates project data; the only write is the exactly-once
 * ingestion of messages the provider actually returned.
 */
export async function progressiveCommunicationSearch(
  clues: CommunicationSearchClues,
  world?: AssistantWorld,
): Promise<CommunicationSearchOutcome> {
  const now = clues.now ?? Date.now();
  const limit = Math.max(1, Math.min(clues.limit ?? 20, 50));
  const strategies: string[] = [];
  // Privacy-safe timings (milliseconds and counts only): where a slow search
  // spends its time, so a performance claim is measured rather than guessed.
  const tStart = Date.now();
  const w = await (world ? Promise.resolve(world) : loadAssistantWorld());
  const worldMs = Date.now() - tStart;
  const resolved = resolveClues(clues, w);

  const resolvedProjects = resolveClueProject(clues, w);
  const projectName = resolved.projectId
    ? resolvedProjects.find((p) => p.id === resolved.projectId)?.name ?? ''
    : resolvedProjects.length === 1
      ? resolvedProjects[0].name
      : '';
  // The canonical project row, when the clues resolved exactly one. Its own
  // code/number/name words become mailbox criteria, and its identity is the
  // LOCAL egress filter: a project-scoped search must never carry another
  // project's message into the follow-up cloud request.
  const scopedProject: ProjectRef | undefined = resolved.projectId
    ? w.projects.find((p) => p.id === resolved.projectId)
    : undefined;

  const rankingContext: RankContext = {
    identity: resolved.identity,
    personQuery: resolved.personQuery,
    projectId: resolved.projectId,
    projectName,
    projectNr: scopedProject?.projectNr,
    aliasKeys: resolved.projectId
      ? w.aliases.filter((a) => a.projectId === resolved.projectId).map((a) => String(a.aliasKey ?? ''))
      : [],
    topic: clues.topic ?? clues.text,
    dateHintMs: clues.dateHintMs,
    threadId: clues.threadId,
    entity: resolved.entity,
    projectNames: new Map(w.projects.map((p) => [p.id, p.name])),
  };

  // ── 1. The ledger, one criterion per pass ─────────────────────────────────
  const ledgerById = new Map<string, Communication>();
  if (!clues.forceProvider) {
    for (const pass of buildLedgerPasses(clues, resolved, scopedProject)) {
      let rows: Communication[] = [];
      try {
        rows = (await ipc.communication.search({ ...pass.criteria, limit: limit * 2 })) ?? [];
      } catch (e) {
        appWarn('[Assistant]', 'A ledger search pass failed', { pass: pass.label, error: String(e) });
      }
      // A project-scoped search only keeps a row that is ALREADY on the project,
      // or an unresolved row the canonical engine places on it. A row on another
      // project is never included, even when the term appears in its text.
      if (scopedProject) {
        rows = rows.filter((row) => {
          if (row.projectId) return row.projectId === scopedProject.id;
          return messageConcernsProject(
            {
              subject: row.subject ?? '',
              body: row.bodyText ?? '',
              senderEmail: row.senderEmail ?? '',
              senderName: row.senderName ?? '',
            },
            scopedProject,
          );
        });
      }
      strategies.push(`${pass.label} → ${rows.length}`);
      for (const row of rows) ledgerById.set(String(row.id), row);
    }
  }

  const ledgerRanked = rankCommunications([...ledgerById.values()], rankingContext, limit);
  if (!clues.forceProvider && isSufficient(ledgerRanked)) {
    appLog('[Assistant]', 'Communication search answered from the ledger', {
      worldMs,
      ledgerMs: Date.now() - tStart - worldMs,
      candidates: ledgerRanked.length,
      strategies: strategies.length,
    });
    return {
      ok: true,
      reason: '',
      candidates: ledgerRanked,
      ledgerMatches: ledgerById.size,
      providerMatches: 0,
      created: 0,
      alreadyKnown: 0,
      persisted: false,
      coverage: { ...EMPTY_COVERAGE, complete: true, windowLabel: 'the communications record' },
      sufficientEvidence: true,
      strategies,
      resolvedPerson: resolved.identity?.state === 'resolved' ? { ...resolved.identity.person } : undefined,
      resolvedProjects,
      nextStepHint: 'These are already on record; quote the excerpt, not a paraphrase.',
    };
  }

  // ── 2. The provider, widening deterministically ───────────────────────────
  const state: ProviderRunState = {
    messages: [],
    seen: new Set(),
    pages: 0,
    scanned: 0,
    providerReadOk: false,
    anyComplete: false,
    lastComplete: false,
    incompleteReason: '',
    lastWindow: { sinceMs: 0, untilMs: 0, label: 'none' },
    foldersWalked: [],
  };

  const windows = buildProviderWindows(clues, now);
  const passes = buildProviderPasses(clues, resolved, scopedProject);
  const providerMessages: InboxMessage[] = [];
  let stopReason = '';
  let passCount = 0;
  let strongFound = false;
  // The WIDEST window subsumes the narrower ones, so a "not found" is only as
  // complete as its passes: one that stopped at its page or scan bound there
  // means the widest scope was not fully read.
  const widest = windows[windows.length - 1];
  let widestIncomplete = '';
  const startedAt = Date.now();
  const deadlineMs = startedAt + SEARCH_TIME_BUDGET_MS;

  outer: for (const window of windows) {
    for (const pass of passes) {
      // A cap reached with work still planned is an INCOMPLETE search, and must
      // say so. These two breaks used to leave `stopReason` empty, so a walk
      // that stopped after 12 of 24 planned passes — before the wider windows
      // and the subfolder/archive scope were tried — was reported `complete`,
      // and "nothing matched" read as "it is not in the mailbox" (3.67.1 review).
      if (passCount >= MAX_PROVIDER_PASSES) {
        stopReason = `the search reached its limit of ${MAX_PROVIDER_PASSES} passes before every scope was tried`;
        break outer;
      }
      if (providerMessages.length >= MAX_PROVIDER_MESSAGES) {
        stopReason = 'the search reached its own message ceiling with more to read';
        break outer;
      }
      if (Date.now() > deadlineMs) {
        stopReason = 'the search reached its own time budget';
        break outer;
      }
      passCount += 1;
      const before = state.messages.length;
      const passStarted = Date.now();
      const run = await runProviderPass(pass, window, clues, state, deadlineMs, scopedProject);
      const passMs = Date.now() - passStarted;
      const added = state.messages.length - before;
      strategies.push(
        `mailbox: ${pass.label} in ${window.label} → ${added}${run.ok ? '' : ` (failed: ${run.reason})`} [${(passMs / 1000).toFixed(1)} s]`,
      );
      if (added > 0) providerMessages.push(...state.messages.slice(before));
      if (!run.ok) {
        stopReason = run.reason;
      } else if (window === widest && !run.complete && !widestIncomplete) {
        widestIncomplete = run.reason || 'the widest scope was not read to its end';
      }

      // Should we keep widening? Only when nothing strong has been seen yet.
      if (added > 0) {
        const provisional = rankCommunications(providerMessages.map(provisionalRow), rankingContext, limit);
        if (isSufficient(provisional)) {
          strongFound = true;
          stopReason = '';
          break outer;
        }
      }
      // A complete, empty first pass window is information too: with no strong
      // hit anywhere, one full tier is enough before the next (wider) one.
      if (state.messages.length >= MAX_PROVIDER_MESSAGES) {
        stopReason = 'the search reached its own message ceiling with more to read';
        break outer;
      }
    }
  }
  if (!stopReason && !strongFound) {
    // Three distinct outcomes, and they must not collapse into one:
    //   • nothing was attempted    → not a failure; the record simply answered
    //     (or there was no criterion to narrow a mailbox read)
    //   • the walk completed        → an honest "it is not there"
    //   • the walk started and ran out → say why, so "more may exist" is true
    if (passCount > 0 && !state.anyComplete) {
      stopReason = state.incompleteReason || 'the search did not finish';
    } else if (widestIncomplete) {
      stopReason = widestIncomplete;
    }
  }

  // ── 3. Ingest once, read the canonical rows back ──────────────────────────
  // Only when this turn may persist. A read-only search still SHOWS what it
  // found (provisional rows below), so "the mailbox had it" is not hidden, but
  // it creates no durable row and nothing provisional can be cited.
  const persist = clues.persist !== false;
  let created = 0;
  let alreadyKnown = 0;
  let persisted = false;
  if (persist && state.messages.length > 0) {
    const ingest = clues.ingest ?? ingestInboxMessages;
    try {
      const result = await ingest(state.messages);
      created = result.created;
      alreadyKnown = result.seen - result.created;
      persisted = true;
    } catch (e) {
      appWarn('[Assistant]', 'Could not record the messages a search found', { error: String(e) });
    }
  }

  const providerMs = Date.now() - startedAt;
  const readBackStarted = Date.now();
  const providerRows = await readBackByExternalIds(
    state.messages.map((m) => m.entryId),
    {
      sinceMs: Math.min(...state.messages.map((m) => Number(m.receivedAt) || now)) - DAY_MS,
      untilMs: now + DAY_MS,
    },
  );
  const byId = new Map<string, Communication>();
  for (const row of ledgerById.values()) byId.set(String(row.id), row);
  const canonicalExternalIds = new Set<string>();
  for (const row of providerRows) {
    byId.set(String(row.id), row);
    canonicalExternalIds.add(String(row.externalId));
  }
  // A message that could not be written to the ledger must still be SHOWN — it
  // was genuinely found, and hiding it behind a storage failure is the "failure
  // reads as an absence" defect this codebase keeps closing. It is marked with a
  // provider id so nothing downstream mistakes it for a citable ledger row.
  for (const m of state.messages) {
    if (canonicalExternalIds.has(m.entryId)) continue;
    byId.set(`provider:${m.entryId}`, provisionalRow(m));
  }

  const ranked = rankCommunications([...byId.values()], rankingContext, limit);
  const sufficient = isSufficient(ranked);

  if (ranked.length > 0 || state.providerReadOk) {
    appLog('[Assistant]', 'Mailbox searched (progressive)', {
      passes: passCount,
      providerMessages: state.messages.length,
      worldMs,
      providerMs,
      readBackMs: Date.now() - readBackStarted,
      totalMs: Date.now() - tStart,
      pages: state.pages,
      scanned: state.scanned,
      candidates: ranked.length,
      created,
      alreadyKnown,
      sufficient,
    });
  }

  // ── 4. An observed alias, learned only when the evidence is exact ─────────
  if (providerMessages.length >= 2 && resolved.projectId && resolved.identity?.state !== 'resolved') {
    void learnAliasFromEvidence(clues, w, providerMessages, resolved.projectId);
  }

  const coverage: ProviderCoverage = {
    providerRead: state.providerReadOk,
    complete: state.anyComplete && !stopReason,
    incompleteReason: stopReason,
    pages: state.pages,
    itemsScanned: state.scanned,
    window: { sinceMs: state.lastWindow.sinceMs, untilMs: state.lastWindow.untilMs },
    windowLabel: state.lastWindow.label,
    foldersWalked: state.foldersWalked,
  };

  return {
    ok: state.providerReadOk,
    reason: state.providerReadOk ? '' : stopReason || 'the mailbox could not be searched',
    candidates: ranked,
    ledgerMatches: ledgerById.size,
    providerMatches: state.messages.length,
    created,
    alreadyKnown,
    persisted,
    coverage,
    sufficientEvidence: sufficient,
    strategies,
    resolvedPerson: resolved.identity?.state === 'resolved' ? { ...resolved.identity.person } : undefined,
    resolvedProjects,
    nextStepHint: buildNextStepHint(ranked, coverage, resolved),
  };
}

/**
 * A provider message as a ledger-SHAPED row, for provisional ranking only.
 *
 * The fields that matter to ranking come straight from the provider read; the id
 * is deliberately prefixed so a caller can tell it apart from a canonical row
 * (an id that is not in `communications` cannot be opened or cited).
 */
export function provisionalRow(m: InboxMessage): Communication {
  return {
    id: `provider:${m.entryId}`,
    provider: 'outlook',
    account: '',
    externalId: m.entryId,
    threadId: String(m.conversationId ?? ''),
    kind: 'email',
    subject: m.subject ?? '',
    bodyText: m.body ?? '',
    timestamp: Number(m.receivedAt) || 0,
    endTimestamp: null,
    senderName: m.senderName ?? '',
    senderEmail: m.senderEmail ?? '',
    participants: m.toRecipients ?? '[]',
    projectId: null,
    associationState: 'unresolved',
    associationEvidence: '',
    associationSource: '',
    associationCandidates: '[]',
    analysisState: 'pending',
    analysisVersion: '',
    analysisJson: '',
    analysisError: '',
    analysisAttempts: 0,
    analysisAt: null,
    dismissed: false,
    rawMetadata: '{}',
    createdAt: 0,
    updatedAt: 0,
  } as unknown as Communication;
}

/**
 * Learn an observed alias from provider evidence, without ever blocking the
 * search.
 *
 * The evidence rule is exact: at least two DIFFERENT messages must **name the
 * token** AND the canonical engine must independently place every one of them
 * on the same project. Requiring the token is the whole point — a set of
 * messages that merely concern one project is not evidence about a shorthand
 * for it, and an observed alias is a PRIOR the search consults before the
 * canonical engine, so a wrong mapping permanently hijacks that shorthand
 * (only a user confirmation can move one).
 */
async function learnAliasFromEvidence(
  clues: CommunicationSearchClues,
  world: AssistantWorld,
  messages: InboxMessage[],
  projectId: string,
): Promise<void> {
  const token = String(clues.projectAlias ?? '').trim();
  if (!token || token.length < 3) return;
  const project = world.projects.find((p) => p.id === projectId);
  if (!project) return;

  const tokenKey = aliasKeyFor(token);
  if (!tokenKey) return;
  // WHOLE-WORD evidence: containment on squashed text learned aliases from
  // words that merely ran together ("fram húsinu" ⊃ "mhus").
  const mentioning = messages.filter((m) => textMentionsAliasKey(`${m.subject ?? ''} ${m.body ?? ''}`, tokenKey));
  if (mentioning.length < 2) return;

  const placements = mentioning.map((m) => {
    const matches = matchAllTextToProjects(m.subject, m.body ?? '', m.senderEmail, m.senderName, [project]);
    const strong = matches.find((c) => c.tier === 'number' || c.tier === 'name' || c.tier === 'abbreviation');
    return { projectId: strong ? projectId : null, communicationId: m.entryId };
  });
  const decision = shouldLearnObservedAlias({ token, placements });
  if (!decision) return;
  // A Frozen or Closed project is not managed, and that includes learning a new
  // shorthand pointing at it — the SAME authority rule the other writes pass.
  const authority = await blockMutationForProjectId(decision.projectId);
  if (authority) return;
  await rememberAlias({
    projectId: decision.projectId,
    alias: token,
    source: 'observed',
    evidence: `seen in ${placements.length} messages that name it and place it on this project`,
  });
}

function buildNextStepHint(
  ranked: RankedCommunication[],
  coverage: ProviderCoverage,
  resolved: ResolvedClues,
): string {
  if (ranked.length === 0) {
    if (!coverage.providerRead) {
      return 'The mailbox could not be read, so nothing can be concluded. Say that plainly.';
    }
    return coverage.complete
      ? 'Nothing matched over complete coverage of the windows that were searched. If the user expects it to exist, ask which project or person it involved.'
      : `Nothing matched in the pages that were read (${coverage.incompleteReason}), so more may exist.`;
  }
  if (ranked.length > 1 && ranked[0].score - ranked[1].score < 15) {
    return 'Several messages match about equally. Say how many you found and let the user pick — do not present one as certain.';
  }
  if (resolved.identity?.state !== 'resolved' && resolved.personQuery) {
    return 'The person could not be resolved to a contact; the results are by name match. Do not claim to know who they are.';
  }
  return 'Answer from the top message: quote its excerpt and cite its id.';
}

/**
 * The sentence the tool returns. States READ vs STORED vs ANALYSED as three
 * different facts, lists the ranked candidates with their reasons, and never
 * lets a bounded search read as full coverage.
 */
export function renderSearchOutcome(
  outcome: CommunicationSearchOutcome,
  clues: CommunicationSearchClues,
): string {
  // The clues are the CALLER's strings — a model builds them, and a model that
  // read a hostile message can copy its text into one. Echoed back they would
  // sit on the head line of a block whose rows carry `[id:…]`, so they are
  // encoded like every other untrusted value here.
  const applied = [
    clues.person ? `person "${encodeEvidenceValue(clues.person, 120)}"` : null,
    clues.projectAlias ? `project "${encodeEvidenceValue(clues.projectAlias, 120)}"` : null,
    clues.topic ?? clues.text ? `topic "${encodeEvidenceValue(clues.topic ?? clues.text, 160)}"` : null,
    clues.subject ? `subject "${encodeEvidenceValue(clues.subject, 160)}"` : null,
    clues.entityRef ? `reference "${encodeEvidenceValue(clues.entityRef, 80)}"` : null,
    clues.dateHintMs ? 'a date you gave (searched approximately)' : null,
    clues.sinceMs ? `from ${new Date(clues.sinceMs).toISOString().slice(0, 10)}` : null,
    clues.untilMs ? `to ${new Date(clues.untilMs).toISOString().slice(0, 10)}` : null,
  ]
    .filter(Boolean)
    .join(', ');

  const personLine = outcome.resolvedPerson
    ? `Person resolved: ${encodeEvidenceValue(outcome.resolvedPerson.name, 80)}${
        outcome.resolvedPerson.email ? ` <${encodeEvidenceValue(outcome.resolvedPerson.email, 80)}>` : ''
      } (${encodeEvidenceValue(outcome.resolvedPerson.evidence, 120)}).`
    : '';
  const projectLine =
    outcome.resolvedProjects.length > 0
      ? `Project understood as: ${outcome.resolvedProjects
          .map((p) => `${encodeEvidenceValue(p.name, 120)} (${p.via})`)
          .join('; ')}.`
      : '';

  const head = [
    `Search: ${applied || 'no criteria'}.`,
    personLine,
    projectLine,
  ]
    .filter(Boolean)
    .join('\n');

  const coverageLine = outcome.coverage.providerRead
    ? outcome.coverage.complete
      ? `Mailbox walked: ${outcome.coverage.pages} page(s), ~${outcome.coverage.itemsScanned} item(s) scanned, window ${outcome.coverage.windowLabel}.`
      : `Mailbox walk stopped early (${outcome.coverage.incompleteReason}) — more may exist.`
    : outcome.coverage.incompleteReason
      ? // A FAILED read is not the same as a read that was not needed. Saying
        // "the mailbox was not read" here would read as a choice, and "nothing
        // matched" as a fact about the mailbox.
        `The mailbox could NOT be searched: ${outcome.coverage.incompleteReason}. Nothing can be concluded about mail outside the record.`
      : 'The mailbox was not read — the communications record answered.';

  if (outcome.candidates.length === 0) {
    const searched = outcome.strategies.length > 0 ? `\nTried: ${outcome.strategies.slice(0, 12).join(' → ')}` : '';
    // Three DIFFERENT zero results, and they must never read alike:
    //   • the read failed      → nothing can be concluded
    //   • a complete walk      → an honest "it is not there"
    //   • an incomplete walk   → more may exist
    const verdict = outcome.coverage.providerRead
      ? outcome.coverage.complete
        ? 'No communication matched. Over the windows that were searched this is a complete result.'
        : 'No communication matched in the pages that were read; the walk was not complete, so this is not proof it does not exist.'
      : outcome.coverage.incompleteReason
        ? 'No match in the communications record, and the mailbox could not be searched — so nothing can be concluded about mail outside the record.'
        : 'No match in the communications record, and the mailbox was not searched (no criterion could narrow a mailbox read).';
    return (
      `${head}\n${coverageLine}${searched}\n\n${verdict}\n${outcome.nextStepHint}\nNothing was changed.`
    );
  }

  // ONE ROW PER MESSAGE, and this surface tells the model outright to "cite the
  // [id:…]" — so a value that could emit an `[id:…]` of its own is the worst
  // case of the Phase 3C class, not a lesser one. The sender, the subject, the
  // body excerpt, Atlas's own stored reading of the message and the project
  // label are all untrusted text; each is a ONE-LINE field by design here, so
  // each goes through the ONE encoding contract (`evidence/serialize.ts`).
  // Raw, a hostile subject produced a complete second `• [id:rfi-031] … ·
  // Verkís hf.` candidate with a forged approval quote. The `• `, the
  // `[id:…]`, `matched:` and the provider note are the application's.
  const lines = outcome.candidates.slice(0, 12).map((c) => {
    const row = c.communication;
    const when = new Date(Number(row.timestamp)).toISOString().slice(0, 10);
    const who = encodeEvidenceValue(row.senderName || row.senderEmail, 120) || 'unknown sender';
    const excerpt = encodeEvidenceValue(row.bodyText, 200);
    const onProviderOnly = String(row.id).startsWith('provider:');
    const idNote = onProviderOnly ? ' [not yet on the communications record — read from the mailbox]' : '';
    const project = c.projectLabel ? ` · ${encodeEvidenceValue(c.projectLabel, 80)}` : '';
    // A stored analysis is Atlas READING the message — labelled so a summary is
    // never mistaken for the message's own words. It is STILL message data: a
    // summary of a hostile message carries whatever the model wrote about it.
    const analysis = parseStoredAnalysis((row as any).analysisJson);
    const understood = analysis?.summary
      ? `\n    Atlas read it as: ${encodeEvidenceValue(analysis.summary, 400)}`
      : '';
    return (
      `• [id:${row.id}] ${when} · ${who}${project}${idNote}\n` +
      `    "${encodeEvidenceValue(row.subject, 200)}"\n` +
      `    ${excerpt}${understood}\n` +
      // A reason embeds the resolved person's name, the caller's own clue and a
      // canonical row's label, so it is untrusted text too.
      `    matched: ${encodeEvidenceValue(c.reasons.join('; '), 240) || 'weak signal'}`
    );
  });

  const stored = outcome.created > 0 || outcome.alreadyKnown > 0
    ? `${outcome.created} stored for the first time, ${outcome.alreadyKnown} already on record. `
    : '';

  return (
    `${head}\n${coverageLine}\n` +
    `${outcome.candidates.length} candidate(s), strongest first. ${stored}\n` +
    `${lines.join('\n')}\n\n` +
    // READ ONLY is stated for EVERY result, strong or weak: searching never
    // interprets, and nothing here has been applied to a register.
    `These are READ ONLY and not yet interpreted: quote the excerpt and cite the [id:…]. ` +
    (outcome.sufficientEvidence
      ? ''
      : 'The match is NOT strong — say what was searched and what is uncertain rather than presenting a guess. ') +
    `To turn any of it into a project change, it goes through a review and a proposal.\n` +
    outcome.nextStepHint +
    (outcome.created > 0
      ? `\nNo project register was changed. ${outcome.created} message(s) were added to the local communications ledger so they could be read` +
        (outcome.alreadyKnown > 0 ? `; ${outcome.alreadyKnown} were already on record.` : '.')
      : outcome.alreadyKnown > 0
        // A repeat search re-read the message but wrote no new durable row.
        // That is the `wasApplied()` "nothing changed" case, not a read-only
        // turn that refused to save: the row is already on the record.
        ? `\nNothing was changed. ${outcome.alreadyKnown} message(s) were already on the local communications ledger.`
        : outcome.providerMatches > 0
          ? `\nNo project register was changed. ${outcome.providerMatches} message(s) were READ from the mailbox but NOT saved to the local communications ledger — this turn had read-only authority. The results are provisional and cannot be cited until they are saved by an authorised request.`
          : '\nNothing was changed.')
  );
}
