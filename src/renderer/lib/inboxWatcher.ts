/**
 * The inbound sense, on a timer.
 *
 * `fetch_inbox` gave Atlas the ability to read mail when it decided to. That
 * still leaves the interesting case impossible: a consultant answers an RFI at
 * 16:40 and nobody finds out until somebody thinks to ask. For the assistant to
 * notice things, something has to look without being told.
 *
 * Deliberate design choices, each of which is the conservative one:
 *
 *   * **Opt-in.** Reading your mailbox on a schedule is not a default. Off
 *     until switched on in Settings.
 *
 *   * **It does not write to the Email Register by itself.** The register is a
 *     user-visible project record; auto-filing every message would flood it and
 *     make it untrustworthy. The watcher only decides "this looks like it
 *     concerns project X" and hands that to the planning cycle, which then
 *     chooses whether to `log_email`, raise an RFI, or ignore it.
 *
 *   * **Relevance is matched, not guessed.** A message is surfaced only when it
 *     mentions a project by name, by project number, or continues a thread with
 *     someone already in that project's correspondence. Everything else is
 *     ignored silently — no model call, no cost, no noise.
 *
 *   * **Seen messages are remembered by EntryID**, so the same mail is never
 *     raised twice however often the watcher runs.
 *
 *   * **A digest-style sender (Forma, ACC, …) re-mails the same open issue
 *     every cycle.** Ticket references (`#134`) are extracted deterministically
 *     — never left to the model, which summarises `log_email`'s `body` and can
 *     drop the number it paraphrased away — and a message whose issues are ALL
 *     already logged for that project is suppressed before it ever reaches the
 *     planner. One with a genuinely new issue is still surfaced, flagged NEW.
 */

import { tauriAdapter } from './tauriAdapter';
import { isTerminalProjectStatus } from './projectLifecycle';
import { appLog } from '../store/useLogStore';
import { matchTextToProject, type ProjectRef } from './projectTextMatch';
import {
  INBOX_PAGE_SIZE,
  runInboxSync,
  type InboxBatchRequest,
  type InboxBatchResult,
  type InboxSyncOutcome,
  type IngestResult,
} from './communications/sync';

export type { ProjectRef };

const SEEN_KEY = 'gn_inbox_seen_entry_ids_v1';
/** Keep the seen-set bounded; an EntryID is ~70 chars and a mailbox is busy. */
const SEEN_CAP = 800;

const SEEN_TICKETS_KEY = 'gn_inbox_seen_tickets_v1';
/** Keep each project's remembered ticket refs bounded. */
const TICKET_CAP = 200;

export interface InboxMessage {
  entryId: string;
  /** Outlook's own thread identity (ConversationID), when the reader supplies it. */
  conversationId?: string;
  receivedAt: number;
  receivedText: string;
  senderName: string;
  senderEmail: string;
  /** The provider's rendered recipient line, kept for participants. */
  toRecipients?: string;
  subject: string;
  body: string;
  unread: boolean;
  hasAttachments: boolean;
  attachments: string[];
}

/** A message the watcher believes concerns a specific project. */
export interface InboxMatch {
  message: InboxMessage;
  projectId: string;
  projectName: string;
  /** Why it matched — shown to the planner so the reasoning is inspectable. */
  matchedOn: string;
  /** Ticket refs (`#134`) in this message not already logged for this project. */
  newTicketRefs?: string[];
}

// ── Seen set ─────────────────────────────────────────────────────────────────

function loadSeen(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(SEEN_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveSeen(seen: Set<string>): void {
  try {
    // Newest last; trim from the front when over the cap.
    const arr = [...seen];
    const trimmed = arr.length > SEEN_CAP ? arr.slice(arr.length - SEEN_CAP) : arr;
    globalThis.localStorage?.setItem(SEEN_KEY, JSON.stringify(trimmed));
  } catch {
    /* private window / storage disabled — the watcher still works, it just re-sees */
  }
}

/** Test seam. */
export function __resetSeen(): void {
  try { globalThis.localStorage?.removeItem(SEEN_KEY); } catch { /* noop */ }
}

// ── Ticket-ref dedup ─────────────────────────────────────────────────────────

/**
 * "Issue #134", "Clash Group #22" — a digest-style sender numbers the thing it
 * is telling you about. Generic on purpose (not Forma-specific): any sender
 * that references work by `#<number>` gets the same dedup for free.
 */
const TICKET_RE = /#(\d{2,6})\b/g;

export function extractTicketRefs(text: string): string[] {
  const refs = new Set<string>();
  for (const m of String(text ?? '').matchAll(TICKET_RE)) refs.add(m[1]);
  return [...refs];
}

export interface TicketDedupResult {
  /** All ticket refs found in this text. */
  refs: string[];
  /** Refs not already in `alreadySeen`. */
  newRefs: string[];
  /** True when refs exist but every one was already seen — a pure repeat. */
  suppressed: boolean;
}

/**
 * Pure decision: given a message's text and what has already been logged for
 * its project, is this a genuinely new issue or a repeat digest?
 *
 * Split out from `pollInbox` so the rule is testable without mocking Outlook.
 */
export function dedupeTicketRefs(text: string, alreadySeen: string[]): TicketDedupResult {
  const refs = extractTicketRefs(text);
  if (refs.length === 0) return { refs: [], newRefs: [], suppressed: false };
  const known = new Set(alreadySeen);
  const newRefs = refs.filter((r) => !known.has(r));
  return { refs, newRefs, suppressed: newRefs.length === 0 };
}

function loadSeenTickets(): Record<string, string[]> {
  try {
    const raw = globalThis.localStorage?.getItem(SEEN_TICKETS_KEY);
    if (!raw) return {};
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
  } catch {
    return {};
  }
}

function saveSeenTickets(byProject: Record<string, string[]>): void {
  try {
    const capped: Record<string, string[]> = {};
    for (const [pid, refs] of Object.entries(byProject)) {
      capped[pid] = refs.length > TICKET_CAP ? refs.slice(refs.length - TICKET_CAP) : refs;
    }
    globalThis.localStorage?.setItem(SEEN_TICKETS_KEY, JSON.stringify(capped));
  } catch {
    /* private window / storage disabled — dedup just stops helping, matching still works */
  }
}

/** Test seam. */
export function __resetSeenTickets(): void {
  try { globalThis.localStorage?.removeItem(SEEN_TICKETS_KEY); } catch { /* noop */ }
}

// ── Matching ─────────────────────────────────────────────────────────────────

/**
 * Does this message concern one of these projects? Thin wrapper over the
 * shared engine in `projectTextMatch.ts` — see there for the actual rules.
 */
export function matchMessageToProject(
  msg: InboxMessage,
  projects: ProjectRef[],
  knownContacts: Map<string, string[]> = new Map()
): InboxMatch | null {
  const hit = matchTextToProject(msg.subject, msg.body, msg.senderEmail, msg.senderName, projects, knownContacts);
  return hit ? { message: msg, ...hit } : null;
}

// ── Poll ─────────────────────────────────────────────────────────────────────

/** Never poll Outlook more often than this, whatever the setting says. */
export const MIN_POLL_MINUTES = 10;

/**
 * Is another inbox check due?
 *
 * Extracted so the interval the user picks in Settings is actually provable,
 * rather than being a slider that moves while the loop quietly does its own
 * thing. Opening a COM connection to Outlook is not free, so the floor holds
 * even if the stored value is nonsense.
 */
export function isPollDue(
  lastPollAt: number,
  intervalMinutes: number | undefined,
  now: number = Date.now()
): boolean {
  const minutes = Math.max(MIN_POLL_MINUTES, Number(intervalMinutes) || 30);
  return now - lastPollAt >= minutes * 60_000;
}

/**
 * How far back a poll should look.
 *
 * Deliberately twice the interval: a message arriving moments before a poll
 * would otherwise fall in the gap between two windows and never be seen. The
 * seen-set makes the overlap free.
 */
export function pollLookbackHours(intervalMinutes: number | undefined): number {
  const minutes = Math.max(MIN_POLL_MINUTES, Number(intervalMinutes) || 30);
  return Math.max(2, Math.ceil((minutes * 2) / 60));
}

export interface InboxPollResult {
  ok: boolean;
  reason?: string;
  scanned: number;
  newMessages: number;
  matches: InboxMatch[];
  /**
   * EVERY message the read returned, matched or not.
   *
   * The planner hand-off carries only project matches, but the communications
   * ledger must not be limited to them: the association engine has signals this
   * watcher's ranking deliberately does not use (a register reference, a thread
   * already confirmed, another project's name in a digest), and an ambiguous
   * message is exactly what the triage surface exists to ask about. Passing the
   * raw list also keeps ONE Outlook read feeding both consumers.
   */
  messages: InboxMessage[];
  /**
   * The paged catch-up that produced `messages`. Its counters are the ingestion
   * accounting (the rows are already persisted), and its `catchUpIncomplete`
   * flag is how the planning surface knows a wider read is still in progress.
   */
  sync?: InboxSyncOutcome;
}

/**
 * The provider read, expressed as one page of the catch-up contract.
 *
 * The reader itself is `scripts/outlook_inbox.ps1`: a window `[sinceMs, untilMs]`
 * (inclusive), a page size, and a `(cursorTimeMs, cursorEntryId)` continuation.
 * `complete` is the reader's own promise that it reached the window floor with
 * no remainder — the only fact that may advance the safe cursor.
 */
export async function fetchInboxBatch(request: InboxBatchRequest): Promise<InboxBatchResult> {
  const empty = {
    messages: [] as InboxMessage[],
    scanned: 0,
    truncated: false,
    incomplete: false,
    complete: false,
    cursorTimeMs: 0,
    cursorEntryId: '',
    foldersWalked: [] as string[],
  };
  try {
    const raw = await tauriAdapter.invoke<any>('outlook_fetch_inbox', {
      sinceMs: request.sinceMs,
      untilMs: request.untilMs,
      maxItems: request.maxItems,
      cursorTimeMs: request.cursorTimeMs,
      cursorEntryId: request.cursorEntryId,
      unreadOnly: false,
      // Provider-side search filters (omitted for an ordinary window read).
      ...(request.searchText?.trim() ? { searchText: request.searchText.trim() } : {}),
      ...(request.fromText?.trim() ? { fromText: request.fromText.trim() } : {}),
      ...(request.subjectText?.trim() ? { subjectText: request.subjectText.trim() } : {}),
      ...(request.maxScan ? { maxScan: request.maxScan } : {}),
      // Folder scope, only when a caller asked for it — the Inbox alone stays
      // the default for every ordinary read.
      ...(request.includeSubfolders ? { includeSubfolders: true } : {}),
      ...(request.includeArchive ? { includeArchive: true } : {}),
    });
    if (!raw || raw.ok !== true) {
      return { ok: false, reason: raw?.reason ?? 'the Outlook reader returned nothing', ...empty };
    }
    return {
      ok: true,
      messages: Array.isArray(raw.messages) ? raw.messages : [],
      scanned: Number(raw.scanned) || 0,
      truncated: raw.truncated === true,
      incomplete: raw.incomplete === true,
      complete: raw.complete === true,
      cursorTimeMs: Number(raw.cursorTimeMs) || 0,
      cursorEntryId: String(raw.cursorEntryId ?? ''),
      // The folders this read actually walked (v3.67.0). Reported so a search
      // can SAY how far it looked instead of implying the whole mailbox.
      foldersWalked: Array.isArray(raw.foldersWalked) ? raw.foldersWalked.map(String) : [],
    };
  } catch (e) {
    return { ok: false, reason: String(e), ...empty };
  }
}

export interface PollInboxOptions {
  /** The user's watcher interval, so a FIRST sync reads at least its own promise. */
  intervalMinutes?: number;
  maxItemsPerBatch?: number;
  now?: number;
  /** Test seam: the provider read. Defaults to the real Outlook reader. */
  fetchBatch?: (request: InboxBatchRequest) => Promise<InboxBatchResult>;
  /** Test seam: the ledger write. */
  ingest?: (messages: InboxMessage[]) => Promise<IngestResult>;
}

/**
 * Read Outlook — every page of the window, not just the newest page — and
 * return what concerns a live project.
 *
 * The paging and the safe cursor live in `runInboxSync`; this function adds the
 * watcher's own concern (relevance matching over what was read) and keeps the
 * one-read-two-consumers handoff. It costs no model call.
 */
export async function pollInbox(options: PollInboxOptions = {}): Promise<InboxPollResult> {
  const sync = await runInboxSync({
    fetchBatch: options.fetchBatch ?? fetchInboxBatch,
    ingest: options.ingest,
    now: options.now,
    firstSyncLookbackHours: pollLookbackHours(options.intervalMinutes),
    maxItemsPerBatch: options.maxItemsPerBatch ?? INBOX_PAGE_SIZE,
  });

  const empty: InboxPollResult = {
    ok: false,
    reason: sync.reason || undefined,
    scanned: sync.fetched,
    newMessages: 0,
    matches: [],
    messages: sync.messages,
    sync,
  };

  // Nothing was read at all (Outlook closed, a wedged COM call, a script
  // failure): report it, and leave the previous cycle's poll untouched.
  if (sync.batches === 0 && sync.messages.length === 0) return empty;

  const messages = sync.messages;
  const seen = loadSeen();
  const fresh = messages.filter((m) => m.entryId && !seen.has(m.entryId));

  if (fresh.length === 0) {
    return { ok: true, scanned: sync.fetched, newMessages: 0, matches: [], messages, sync };
  }

  // Projects worth matching against — archived/completed ones only add noise.
  let projects: ProjectRef[] = [];
  try {
    const all = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
    projects = all
      // The association pool: a Frozen or Closed project still ACCEPTS evidence
      // (its mail is filed, its threads keep their memory) — what it does not
      // accept is management. Excluding it here would blind the ledger; the
      // management gates live in the pipeline's analysis step and in
      // `projectAuthority`, not in whether a message can be placed on a project.
      .filter((p) => !isTerminalProjectStatus(p.status))
      .map((p) => ({ id: p.id, name: p.name, projectNr: p.projectNr }));
  } catch {
    projects = [];
  }

  // Senders already on record per project, for the thread-continuation match.
  const knownContacts = new Map<string, string[]>();
  try {
    for (const p of projects) {
      const emails = (await tauriAdapter.invoke<any[]>('emailIntel:list', { projectId: p.id }).catch(() => [])) || [];
      const senders = emails
        .map((e) => String(e.senderEmail || e.senderName || '').trim())
        .filter(Boolean);
      if (senders.length) knownContacts.set(p.id, senders);
    }
  } catch {
    /* correspondence history is a bonus signal, not a requirement */
  }

  const matches: InboxMatch[] = [];
  const seenTickets = loadSeenTickets();
  for (const m of fresh) {
    const hit = matchMessageToProject(m, projects, knownContacts);
    if (hit) {
      const { refs, newRefs, suppressed } = dedupeTicketRefs(
        `${m.subject} ${m.body}`,
        seenTickets[hit.projectId] ?? []
      );
      if (suppressed) {
        // Every issue in this digest was already logged for this project —
        // a pure repeat. Suppress it: no reactive trigger, no model call.
        appLog('[InboxWatcher]', 'Suppressed repeat digest (no new issues)', {
          subject: m.subject,
          projectId: hit.projectId,
          refs,
        });
      } else {
        matches.push(refs.length > 0 ? { ...hit, newTicketRefs: newRefs } : hit);
      }
      if (refs.length > 0) {
        seenTickets[hit.projectId] = [...new Set([...(seenTickets[hit.projectId] ?? []), ...refs])];
      }
    }
    // Mark EVERY fresh message seen, matched or not. An unmatched message that
    // stays unseen would be re-evaluated forever.
    seen.add(m.entryId);
  }
  saveSeen(seen);
  saveSeenTickets(seenTickets);

  if (matches.length > 0) {
    appLog('[InboxWatcher]', `${matches.length} new message(s) concern a live project`, {
      subjects: matches.map((m) => m.message.subject),
    });
  }

  return { ok: true, scanned: sync.fetched, newMessages: fresh.length, matches, messages, sync };
}

/**
 * The planning-prompt block for mail that just arrived.
 *
 * Carries the sender, subject and a body extract so Atlas can decide what the
 * message MEANS, not merely that it exists — the whole point is that it acts on
 * the content rather than reporting "you have mail".
 *
 * `interpreted` holds the provider entry ids of messages whose meaning is now
 * carried by a validated communications analysis (with its own evidence and its
 * own approval-gated proposals). Those are shown as a one-line pointer instead of
 * their raw text: one email must not be interpreted twice by two paths, and the
 * second interpretation has no evidence trail. A message that has NOT been
 * interpreted — analysis pending, provider down, no cloud configured — is still
 * shown in full, so the loop never loses the only reading of it that exists.
 */
export function renderInboxMatchesForPrompt(
  matches: InboxMatch[],
  projectId: string,
  interpreted: Set<string> = new Set(),
): string {
  const mine = matches.filter((m) => m.projectId === projectId);
  if (mine.length === 0) return '';

  const awaiting = mine.filter((m) => !interpreted.has(m.message.entryId));
  const alreadyInterpreted = mine.filter((m) => interpreted.has(m.message.entryId));

  const lines = awaiting
    .slice(0, 4)
    .map((m) => {
      // 1000 chars, not 300 — a digest email's substance (issue numbers, who's
      // overdue, who it's assigned to) sits well past the header/greeting that
      // used to be all that fit.
      const body = String(m.message.body ?? '').slice(0, 1000);
      const newRefsLine =
        m.newTicketRefs && m.newTicketRefs.length > 0
          ? `\n    NEW: ${m.newTicketRefs.map((r) => `#${r}`).join(', ')} (not previously logged for this project)`
          : '';
      return (
        `  • [${m.message.receivedText}] ${m.message.senderName}` +
        `${m.message.senderEmail ? ` <${m.message.senderEmail}>` : ''} — matched on ${m.matchedOn}\n` +
        `    SUBJECT: ${m.message.subject}` +
        newRefsLine +
        `\n    ${body}` +
        (m.message.hasAttachments ? `\n    ATTACHMENTS: ${m.message.attachments.join(', ')}` : '')
      );
    })
    .join('\n');

  const interpretedNote =
    alreadyInterpreted.length > 0
      ? `\nALREADY READ BY THE COMMUNICATIONS REVIEW (${alreadyInterpreted.length}): ` +
        alreadyInterpreted
          .slice(0, 4)
          .map((m) => `"${m.message.subject}"`)
          .join(', ') +
        '\n  Its content has been analysed in this project\'s New project information, where any' +
        '\n  change it implies is proposed for the user to approve. Do NOT re-interpret or act on' +
        '\n  it here — call list_communications if you need what was concluded from it.'
      : '';

  const awaitingBlock =
    awaiting.length > 0
      ? `\nNEW MAIL SINCE THE LAST CYCLE (${awaiting.length}):\n${lines}\n` +
        `  ACTION: Decide what each one MEANS for this project, do not just note that it arrived.\n` +
        `  If it answers an outstanding RFI, update_rfi and link_entities it to whatever it affects.\n` +
        `  If it commits you to something, create_task. If it needs a formal answer, create_rfi.\n` +
        `  If it changes cost or programme, say so. Use log_email to put it on the project record.\n` +
        `  If it is routine, ignore it — do NOT log_email every message.`
      : '';

  return awaitingBlock + interpretedNote;
}
