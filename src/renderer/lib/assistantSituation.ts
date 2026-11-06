/**
 * What Atlas ALREADY knows, before it answers — a bounded, deterministic block
 * of assistant state injected into the chat prompt's volatile tail.
 *
 * The asymmetry this closes: the autonomous loop could see the mailbox and the
 * calendar, and chat could not. Even after the chat-facing senses exist, an
 * assistant that must perform a fresh external read to answer "hvað er nýtt?"
 * is not an assistant — and one that answers "nothing new" without knowing
 * whether the last read succeeded is worse.
 *
 * Everything here comes from recorded application state:
 *
 *   - when the mailbox/calendar was last read and whether it worked (the
 *     freshness fields in `communication_sync_state`, written by the syncs
 *     themselves, never inferred);
 *   - how many project-scoped messages await analysis, and how many messages
 *     could not be matched to a project (the ledger);
 *   - how many possible updates await approval (the ONE proposal subsystem);
 *   - what is on Dagatal today;
 *   - what Atlas actually did today (the Activity ledger).
 *
 * Bounded by construction: counts plus at most three names per section, a hard
 * character cap, and a short cache so rapid turns do not re-query. No message
 * bodies, no secrets, no Activity history dump. This is DATA for the model; the
 * wording a PM reads is still composed by the model in their language.
 */

import { tauriAdapter } from './tauriAdapter';
import { ipc } from './ipc';
import { formatTime } from './dateFormat';
import { encodeEvidenceValue } from './evidence/serialize';
import { loadSyncState, type CommunicationSyncState } from './communications/sync';
import {
  briefingMarkFor,
  commitBriefing,
  computeMark,
  isAfterMark,
  unseenItems,
  type BriefingMark,
} from './communications/briefingWatermark';
import { loadAtlasActivity } from './atlasActivity';
import { isDecisionNote, noteExcerpt, noteProjectId, noteTitle, noteUpdatedAt } from './projectNotes';

export const SITUATION_BUDGET_CLOUD = 1400;
export const SITUATION_BUDGET_LOCAL = 700;

export interface SituationActivityRow {
  title: string;
  eventType: string;
}

export interface SituationEventRow {
  title: string;
  startDate: number;
}

/**
 * A recorded DECISION NOTE, as a pointer for the model.
 *
 * Bounded title + excerpt only. A decision is a saved project note, not a
 * formal approval, and this block never says otherwise.
 */
export interface SituationDecisionNote {
  id: string;
  title: string;
  excerpt: string;
}

export interface SituationInputs {
  now: number;
  sync: CommunicationSyncState;
  /** Project-scoped messages awaiting analysis (the pipeline queue). */
  pendingAnalysis: number;
  pendingAnalysisCapped: boolean;
  /** Pending communication proposals — updates waiting for the user. */
  pendingProposals: number;
  /** Messages the association engine could not place on one project. */
  ambiguous: number;
  /** Dagatal events today (bounded by the caller). */
  todayEvents: SituationEventRow[];
  /** Activity recorded since the start of the local day (bounded). */
  activityToday: SituationActivityRow[];
  /**
   * Decision notes recorded for the project on screen. Present only when a
   * project-scoped read succeeded; `failed` is its own state so the model can
   * never read a failed note read as "no decisions are recorded".
   */
  decisionNotes?: SituationDecisionNote[];
  decisionNotesState?: 'read' | 'failed' | 'not_scoped';
  decisionNotesError?: string;
  /**
   * "Since we last spoke" — assembled from the DURABLE watermark, not from a
   * timestamp in the prompt. `markAt` is when the last briefing was actually
   * delivered to the user (null = never); `unseen*` are the items that arrived
   * after it, as recorded facts.
   */
  briefing: SituationBriefing;
}

export interface SituationBriefing {
  /** When the last briefing was delivered, or null when none ever was. */
  markAt: number | null;
  /** Newest unseen messages, bounded — enough to name what changed. */
  unseenMessages: Array<{ at: number; subject: string }>;
  /** Total unseen, which may exceed the bounded list. */
  unseenMessageCount: number;
  /** Proposed updates raised since the last briefing. */
  unseenProposals: number;
}

const EMPTY_BRIEFING: SituationBriefing = {
  markAt: null,
  unseenMessages: [],
  unseenMessageCount: 0,
  unseenProposals: 0,
};

function minutesAgo(now: number, at: number): number {
  return Math.max(0, Math.round((now - at) / 60_000));
}

/** One truthful freshness sentence per sense. Never claims a read that failed. */
export function freshnessLine(
  label: string,
  attemptAt: number,
  ok: boolean,
  reason: string,
  now: number,
): string {
  if (!attemptAt) return `${label}: never read yet.`;
  const mins = minutesAgo(now, attemptAt);
  const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
  if (ok) return `${label}: last read ${ago}.`;
  const why = reason ? ` (${reason})` : '';
  return `${label}: the last read attempt failed ${ago}${why}.`;
}

/** Pure assembly, so the exact block is testable without IPC. */
export function summarizeSituation(inputs: SituationInputs): string {
  const { sync, now } = inputs;

  // Nothing has ever been read and nothing is pending: one honest line beats two
  // "never read yet" lines that read as a broken sense. (A fresh install, and the
  // small local budget, both prefer this.)
  // A project-scoped note read is itself recorded state: even "none found" is
  // a fact about the project, not an empty install. Only the pre-feature
  // fixture (no note state at all) may take the empty-install shortcut.
  const hasDecisionNoteState =
    inputs.decisionNotesState === 'read' || inputs.decisionNotesState === 'failed';
  const nothingRecorded =
    !hasDecisionNoteState &&
    !sync.lastInboxAttemptAt &&
    !sync.lastCalendarAttemptAt &&
    !sync.lastCatchUpIncomplete &&
    !sync.inboxCatchUp &&
    inputs.pendingAnalysis === 0 &&
    inputs.pendingProposals === 0 &&
    inputs.ambiguous === 0 &&
    inputs.todayEvents.length === 0 &&
    inputs.activityToday.length === 0 &&
    (inputs.decisionNotes?.length ?? 0) === 0;
  if (nothingRecorded) {
    return (
      '## Atlas assistant state\n' +
      'No assistant state recorded yet in this install — no sense has been read and nothing is pending.'
    );
  }

  const lines: string[] = ['## Atlas assistant state'];

  lines.push(freshnessLine('Mailbox', sync.lastInboxAttemptAt, sync.lastInboxOk, sync.lastInboxReason, now));
  lines.push(
    freshnessLine('Calendar', sync.lastCalendarAttemptAt, sync.lastCalendarOk, sync.lastCalendarReason, now),
  );

  if (sync.inboxCatchUp) {
    lines.push(
      `Mail catch-up: in progress (started ${minutesAgo(now, sync.inboxCatchUp.startedAt)} min ago, ` +
        `${sync.inboxCatchUp.fetched} records so far).`,
    );
  } else if (sync.lastCatchUpIncomplete) {
    const mins = minutesAgo(now, sync.lastCatchUpIncomplete.at);
    lines.push(`Mail catch-up: incomplete ${mins} min ago — ${sync.lastCatchUpIncomplete.reason}.`);
  }

  if (inputs.pendingAnalysis > 0) {
    lines.push(
      inputs.pendingAnalysisCapped
        ? `Communications: 50+ project messages await analysis (at least).`
        : `Communications: ${inputs.pendingAnalysis} project message(s) await analysis.`,
    );
  }
  if (inputs.pendingProposals > 0) {
    lines.push(`Possible updates awaiting the user's approval: ${inputs.pendingProposals}.`);
  }
  if (inputs.ambiguous > 0) {
    lines.push(`Messages that could not be matched to one project: ${inputs.ambiguous}.`);
  }

  if (inputs.todayEvents.length > 0) {
    const names = inputs.todayEvents
      .slice(0, 3)
      .map((e) => `${formatTime(e.startDate)} ${encodeEvidenceValue(e.title, 80)}`)
      .join('; ');
    lines.push(`Dagatal today (${inputs.todayEvents.length}): ${names}.`);
  }

  if (inputs.activityToday.length > 0) {
    const names = inputs.activityToday
      .slice(0, 3)
      .map((a) => encodeEvidenceValue(a.title, 80))
      .join('; ');
    lines.push(`Atlas activity today (${inputs.activityToday.length} recorded): ${names}.`);
  }

  // ── Recorded decision notes ─────────────────────────────────────────────
  //
  // The live failure this closes: a fresh conversation said nothing was
  // registered while a decision note existed. The note record is a source the
  // assistant ALREADY has; this makes it visible before inference, bounded, and
  // without ever calling a saved note an approval. `failed` is never rendered
  // as "none".
  if (inputs.decisionNotesState === 'read') {
    const notes = inputs.decisionNotes ?? [];
    if (notes.length > 0) {
      const names = notes
        .slice(0, 3)
        .map(
          (note) =>
            `"${encodeEvidenceValue(note.title, 80)}" — ${encodeEvidenceValue(note.excerpt, 120)}`,
        )
        .join('; ');
      lines.push(`Recorded decision notes in this project (${notes.length}): ${names}.`);
    } else {
      lines.push(
        'Recorded decision notes in this project: none found. This is not evidence that no decision was made.',
      );
    }
  } else if (inputs.decisionNotesState === 'failed') {
    const why = inputs.decisionNotesError
      ? ` (${encodeEvidenceValue(inputs.decisionNotesError, 120)})`
      : '';
    lines.push(
      `Recorded decision notes: could not be read${why}. Do not say that none are recorded.`,
    );
  }

  // ── Since we last spoke ────────────────────────────────────────────────
  //
  // The one section that answers the PM's most repeated question, and the only
  // one backed by durable state. It is stated as RECORDED FACT — "3 messages
  // arrived after the briefing you were given at 08:40" — never as a claim about
  // what the user knows, and never as "nothing new" unless the ledger is
  // genuinely empty after the mark AND the mailbox read that produced it
  // succeeded (the freshness lines above carry that second half; if the read
  // failed, the model is told the read failed and must not assert emptiness).
  const briefing = inputs.briefing ?? EMPTY_BRIEFING;
  if (briefing.markAt === null) {
    // No briefing has been delivered in this install. Say so rather than
    // pretending everything is new — "since we last spoke" has no answer yet.
    lines.push('Since the last briefing: none has been delivered yet, so there is no "since" boundary to compare against.');
  } else {
    const ago = minutesAgo(now, briefing.markAt);
    const agoText = ago < 1 ? 'just now' : ago < 60 ? `${ago} min ago` : `${Math.round(ago / 60)} h ago`;
    if (briefing.unseenMessageCount === 0 && briefing.unseenProposals === 0) {
      lines.push(`Since the last briefing (delivered ${agoText}): nothing new has been recorded.`);
    } else {
      const parts = [
        briefing.unseenMessageCount > 0 ? `${briefing.unseenMessageCount} new message(s)` : null,
        briefing.unseenProposals > 0 ? `${briefing.unseenProposals} new proposed update(s)` : null,
      ].filter(Boolean);
      lines.push(`Since the last briefing (delivered ${agoText}): ${parts.join(', ')}.`);
      if (briefing.unseenMessages.length > 0) {
        const names = briefing.unseenMessages
          .slice(0, 3)
          .map((m) => `"${encodeEvidenceValue(m.subject, 120)}"`)
          .join('; ');
        lines.push(`Newest: ${names}.`);
      }
    }
  }

  if (lines.length === 1) {
    // Reachable only when state exists but none of it renders (e.g. only a
    // sync-cursor timestamp): say so rather than presenting an empty section.
    lines.push('No assistant state recorded yet in this install.');
  }

  return lines.join('\n');
}

function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function capText(text: string, budget: number): string {
  if (text.length <= budget) return text;
  const cut = text.slice(0, budget);
  const lastNewline = cut.lastIndexOf('\n');
  return `${lastNewline > 0 ? cut.slice(0, lastNewline) : cut}\n… (state truncated)`;
}

interface SituationCache {
  at: number;
  projectId: string;
  text: string;
}

/** 20 s: a turn's prompt is built once; rapid turns must not re-query five times. */
const CACHE_TTL_MS = 20_000;
let cache: SituationCache | null = null;

/** Test seam. */
export function __resetSituationCache(): void {
  cache = null;
}

export interface BuildSituationOptions {
  projectId?: string;
  now?: number;
  /** Defaults by surface — the caller passes the local figure on local turns. */
  budgetChars?: number;
  /** Test seam. */
  loadInputs?: (projectId: string | undefined, now: number) => Promise<SituationInputs>;
}

/**
 * STAGE 6 PHASE 7 — the structured situation inputs, exported so the live
 * ContextBundle gatherer can DECOMPOSE them into `canonical_state` candidates
 * instead of wrapping the rendered block. This is the same read and the same
 * side effect (`lastShownBriefing`, which `commitDeliveredBriefing` commits),
 * so there is exactly ONE situation read on a turn.
 */
export async function loadSituationInputs(
  projectId: string | undefined,
  now: number
): Promise<SituationInputs> {
  const sync = await loadSyncState();

  let pendingAnalysis = 0;
  let pendingAnalysisCapped = false;
  try {
    const queue = (await ipc.communication.pendingAnalysis(50)) ?? [];
    pendingAnalysis = queue.length;
    pendingAnalysisCapped = queue.length >= 50;
  } catch {
    /* counts degrade to 0 rather than breaking the prompt */
  }

  let pendingProposals = 0;
  try {
    const proposals = (await ipc.atlasProposal.list(projectId, 'pending', 50, 'communication')) ?? [];
    pendingProposals = proposals.length;
  } catch {
    /* same */
  }

  let ambiguous = 0;
  try {
    const rows = (await ipc.communication.list(projectId, 'ambiguous', undefined, undefined, 50)) ?? [];
    ambiguous = rows.length;
  } catch {
    /* same */
  }

  const dayStart = startOfLocalDay(now);
  let todayEvents: SituationEventRow[] = [];
  try {
    const events = (await tauriAdapter.invoke<any[]>('event_list', {
      startDate: dayStart,
      endDate: now + 86_400_000,
    })) || [];
    todayEvents = events
      .filter((e) => Number(e.startDate) >= dayStart && Number(e.startDate) < dayStart + 86_400_000)
      .map((e) => ({ title: String(e.title ?? ''), startDate: Number(e.startDate) }));
  } catch {
    /* Dagatal counts are a nicety */
  }

  let activityToday: SituationActivityRow[] = [];
  try {
    const rows = (await loadAtlasActivity({ limit: 40 })) ?? [];
    activityToday = rows
      .filter((r) => Number(r.createdAt) >= dayStart)
      .map((r) => ({ title: String(r.title ?? ''), eventType: String(r.eventType ?? '') }));
  } catch {
    /* same */
  }

  // Recorded decision notes for the project on screen. One bounded read of the
  // EXISTING note command; the row is filtered again on its project so a
  // backend that ever ignored the filter cannot leak another project's note.
  // A project-less (portfolio) turn does not read notes at all.
  let decisionNotes: SituationDecisionNote[] = [];
  let decisionNotesState: SituationInputs['decisionNotesState'] = 'not_scoped';
  let decisionNotesError = '';
  if (projectId) {
    try {
      const rows = (await ipc.note.list<any>(projectId)) ?? [];
      if (!Array.isArray(rows)) throw new Error('the command did not return a list');
      decisionNotes = rows
        .filter((note) => noteProjectId(note) === projectId && isDecisionNote(note))
        .sort((a, b) => (noteUpdatedAt(b) ?? 0) - (noteUpdatedAt(a) ?? 0))
        .slice(0, 3)
        .map((note) => ({
          id: String(note?.id ?? '').trim(),
          title: noteTitle(note) || '(untitled note)',
          excerpt: noteExcerpt(note, 160),
        }))
        .filter((note) => Boolean(note.id));
      decisionNotesState = 'read';
    } catch (error) {
      decisionNotesState = 'failed';
      decisionNotesError = error instanceof Error ? error.message : String(error);
    }
  }

  const briefing = await loadBriefingInputs(projectId);

  return {
    now,
    sync,
    pendingAnalysis,
    pendingAnalysisCapped,
    pendingProposals,
    ambiguous,
    todayEvents,
    activityToday,
    decisionNotes,
    decisionNotesState,
    decisionNotesError,
    briefing,
  };
}

/**
 * The "since we last spoke" figures.
 *
 * Reads the DURABLE watermark and counts what is recorded after it. Bounded on
 * both sides: the message list is capped so a long absence cannot blow the
 * prompt budget, and every failure degrades to "no briefing boundary" rather
 * than to a claim about what is new.
 */
/**
 * What the most recent briefing block SHOWED, and for which scope — the exact
 * position a delivered answer may commit. Recorded at assembly (not re-read at
 * delivery), so an item that arrives while the model is answering is still new
 * next time: it was never in front of the user.
 */
let lastShownBriefing: { projectId: string | null; mark: BriefingMark } | null = null;

/**
 * Does this message ask what has happened / changed since last time?
 *
 * Deterministic, both languages, Icelandic boundaries written with `\p{L}`
 * (`\b` never fires after á/ð/ö). Deliberately NARROW: only a turn that asked
 * for the news may mark the news as delivered — any other turn merely had the
 * counts in its context, which is not the same as telling the user.
 */
export function isBriefingRequest(message: string): boolean {
  const text = String(message ?? '').toLowerCase();
  return (
    /(?<!\p{L})síðan\s+(við\s+(töluðum|ræddum|spjölluðum)|síðast)(?!\p{L})/u.test(text) ||
    /(?<!\p{L})hvað\s+(er\s+(nýtt|að\s+frétta)|hefur\s+(breyst|gerst))(?!\p{L})/u.test(text) ||
    /(?<!\p{L})eitthvað\s+nýtt(?!\p{L})/u.test(text) ||
    /\bwhat'?s\s+new\b|\bwhat\s+(has\s+)?(changed|happened)\b|\bsince\s+(we\s+)?last\s+(spoke|talked)\b|\bsince\s+last\s+time\b|\bcatch\s+me\s+up\b|\banything\s+new\b/.test(text)
  );
}

/**
 * Commit the briefing the last block showed — the ONE production caller of
 * `commitBriefing`. Call only after an answer to a briefing request has
 * reached the user; a commit with nothing shown is a no-op.
 *
 * Until 3.67.1 nothing called `commitBriefing` at all, so "since we last
 * spoke" never moved: every answer measured from "never briefed".
 */
export async function commitDeliveredBriefing(): Promise<boolean> {
  const shown = lastShownBriefing;
  if (!shown) return false;
  await commitBriefing({ projectId: shown.projectId }, shown.mark);
  // Invalidate the cached block, so the next turn states the new boundary.
  cache = null;
  return true;
}

async function loadBriefingInputs(projectId: string | undefined): Promise<SituationBriefing> {
  try {
    const mark = await briefingMarkFor(projectId ?? null);
    const messages =
      (await ipc.communication.list(projectId, undefined, undefined, undefined, 50)) ?? [];
    const unseen = unseenItems(
      messages.map((m) => ({ at: Number(m.timestamp) || 0, id: String(m.id), subject: String(m.subject ?? '') })),
      mark,
    );
    const proposals =
      (await ipc.atlasProposal.list(projectId, undefined, 50, 'communication')) ?? [];
    const unseenProposalItems = proposals
      .map((p) => ({ at: Number((p as any).createdAt) || 0, id: String(p.id) }))
      .filter((item) => isAfterMark(item, mark));
    const unseenProposals = unseenProposalItems.length;
    const shownMark = computeMark([...unseen, ...unseenProposalItems]);
    lastShownBriefing = shownMark ? { projectId: projectId ?? null, mark: shownMark } : null;
    return {
      markAt: mark ? mark.at : null,
      unseenMessages: unseen
        .slice()
        .reverse()
        .slice(0, 3)
        .map((m) => ({ at: m.at, subject: m.subject })),
      unseenMessageCount: unseen.length,
      unseenProposals,
    };
  } catch {
    return EMPTY_BRIEFING;
  }
}

/**
 * The block, or '' when it cannot be built. Never throws: a prompt is more
 * important than its optional tail.
 */
export async function buildAtlasSituation(options: BuildSituationOptions = {}): Promise<string> {
  const now = options.now ?? Date.now();
  const projectId = options.projectId ?? '';
  if (cache && cache.projectId === projectId && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache.text;
  }
  try {
    const inputs = await (options.loadInputs ?? loadSituationInputs)(options.projectId, now);
    const text = capText(summarizeSituation(inputs), options.budgetChars ?? SITUATION_BUDGET_CLOUD);
    cache = { at: Date.now(), projectId, text };
    return text;
  } catch {
    return '';
  }
}
