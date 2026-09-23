/**
 * Provider-backed mailbox search — the other half of `search_communications`.
 *
 * WHY THIS EXISTS
 *
 * The ledger search answers "what does Atlas already know?". That is the right
 * first question and it cannot answer the one a PM actually asks: *"find the
 * email Arkís sent me about the drainage issue three months ago"*. If that mail
 * was never ingested, no stored row can match it, and a search that only looks
 * at the ledger reports "nothing matched" — which is indistinguishable from
 * "there is no such email", the most misleading answer available.
 *
 * So this is a READER, not a second mailbox: it drives the SAME
 * `scripts/outlook_inbox.ps1` (one inbound sense), over an explicit bounded
 * window, with the reader's own filter arguments. What it finds is persisted
 * through the SAME `ingestInboxMessages` path as any other read, which means the
 * SAME exactly-once identity (`provider + externalId`) applies: a message found
 * by search and later seen by the ordinary poll is ONE row, and repeating the
 * search creates nothing.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 *   • It does not advance the sync cursor. A search proves nothing about
 *     coverage of the window it walked, and the cursor invariant belongs to the
 *     catch-up state machine alone.
 *   • It does not analyse anything. Interpretation stays where it has always
 *     been: `review_communications`, or the background cycle, through the one
 *     analyzer and the proposal authority. The rows land `pending`, exactly as a
 *     freshly polled message does.
 *   • It does not change any Task/RFI/Deliverable/Risk. Finding an email is a
 *     read; the evidence it carries is separated from the actions it might
 *     justify by the proposal subsystem.
 */

import { appLog, appWarn } from '../../store/useLogStore';
import { ipc } from '../ipc';
import { fetchInboxBatch, type InboxMessage } from '../inboxWatcher';
import { ingestInboxMessages } from './sync';
import type { InboxBatchResult, IngestResult } from './sync';
import type { Communication } from './types';

/** How far back a search reaches when the caller names no window. */
export const DEFAULT_SEARCH_LOOKBACK_DAYS = 90;

/** Messages per page, and pages per search — a bounded, stated cost. */
export const SEARCH_PAGE_SIZE = 40;
export const MAX_SEARCH_PAGES = 3;
/** The reader's own enumeration bound for a search: it reads bodies. */
export const SEARCH_MAX_SCAN = 8000;

export interface MailboxSearchCriteria {
  /** Free text: every word must appear in subject, sender or body. */
  text?: string;
  /** Sender name or address. */
  from?: string;
  subject?: string;
  /** Inclusive epoch-ms window; defaults to `DEFAULT_SEARCH_LOOKBACK_DAYS`. */
  sinceMs?: number;
  untilMs?: number;
  /** The user's search limit, honoured after de-duplication. */
  limit?: number;
  now?: number;
  /** Test seams. */
  fetchBatch?: (request: Parameters<typeof fetchInboxBatch>[0]) => Promise<InboxBatchResult>;
  ingest?: (messages: InboxMessage[]) => Promise<IngestResult>;
}

export interface MailboxSearchResult {
  ok: boolean;
  reason: string;
  /** Did the provider answer at all? A failure is never "no matches". */
  providerReadOk: boolean;
  /** Did the walk reach the window floor (so "these are all of them" is true)? */
  complete: boolean;
  /** Why the walk stopped short, when it did. */
  incompleteReason: string;
  /** Messages the provider returned for the criteria. */
  found: number;
  /** Records newly written to the ledger by this search. */
  created: number;
  /** Records already on the ledger that the search also matched. */
  alreadyKnown: number;
  /** Canonical ledger rows, newest first — the same rows every other surface reads. */
  communications: Communication[];
}

const EMPTY: Omit<MailboxSearchResult, 'providerReadOk' | 'reason'> = {
  ok: false,
  complete: false,
  incompleteReason: '',
  found: 0,
  created: 0,
  alreadyKnown: 0,
  communications: [],
};

/**
 * Is a search worth spending a provider read on?
 *
 * The ledger is checked FIRST and answers when it can. This decides the other
 * direction: a search that names no text criteria ("show me everything on
 * record") must never turn into a bounded walk of the mailbox — that is a
 * different request, and answering it with 120 messages is worse than saying the
 * record is what it is.
 */
export function isProviderSearchWarranted(criteria: MailboxSearchCriteria): boolean {
  const text = String(criteria.text ?? '').trim();
  const from = String(criteria.from ?? '').trim();
  const subject = String(criteria.subject ?? '').trim();
  return text.length >= 2 || from.length >= 2 || subject.length >= 2;
}

/**
 * Search the provider, ingest what it returns, and hand back the CANONICAL rows.
 *
 * Nothing here returns a temporary shape: the result is read back out of the
 * `communications` table by id, so a caller can cite `[id:…]`, open the evidence
 * dialog and, later, analyse exactly the row this search produced.
 */
export async function searchProviderMailbox(criteria: MailboxSearchCriteria): Promise<MailboxSearchResult> {
  const now = criteria.now ?? Date.now();
  const fetchBatch = criteria.fetchBatch ?? fetchInboxBatch;
  const ingest = criteria.ingest ?? ingestInboxMessages;
  const limit = Math.max(1, Math.min(criteria.limit ?? 20, 50));

  if (!isProviderSearchWarranted(criteria)) {
    return {
      ...EMPTY,
      reason: 'no text criteria to search the mailbox with',
      providerReadOk: false,
    };
  }

  const sinceMs = Number(criteria.sinceMs) > 0
    ? Number(criteria.sinceMs)
    : now - DEFAULT_SEARCH_LOOKBACK_DAYS * 24 * 3_600_000;
  const untilMs = Number(criteria.untilMs) > 0 ? Number(criteria.untilMs) : now;

  const seen = new Set<string>();
  const messages: InboxMessage[] = [];
  const createdIds: string[] = [];
  let fetched = 0;
  let created = 0;
  let alreadyKnown = 0;
  let failed = 0;
  let cursorTimeMs = 0;
  let cursorEntryId = '';
  let complete = false;
  let providerReadOk = false;
  let incompleteReason = '';

  for (let page = 0; page < MAX_SEARCH_PAGES; page++) {
    let batch: InboxBatchResult;
    try {
      batch = await fetchBatch({
        sinceMs,
        untilMs,
        maxItems: SEARCH_PAGE_SIZE,
        cursorTimeMs,
        cursorEntryId,
        searchText: criteria.text,
        fromText: criteria.from,
        subjectText: criteria.subject,
        maxScan: SEARCH_MAX_SCAN,
      });
    } catch (e) {
      providerReadOk = false;
      incompleteReason = String(e);
      break;
    }
    if (!batch?.ok) {
      providerReadOk = false;
      incompleteReason = batch?.reason ? String(batch.reason) : 'the mailbox reader did not answer';
      break;
    }
    providerReadOk = true;

    const rows = (batch.messages ?? []).filter((m) => m && m.entryId);
    fetched += rows.length;
    for (const m of rows) {
      if (seen.has(m.entryId)) continue;
      seen.add(m.entryId);
      messages.push(m);
    }

    if (batch.complete) {
      complete = true;
      break;
    }
    if (batch.incomplete) {
      incompleteReason = 'the mailbox reader could not enumerate the whole window';
      break;
    }
    const nextTime = Number(batch.cursorTimeMs) || 0;
    const nextId = String(batch.cursorEntryId ?? '');
    if (!batch.truncated || (nextTime === cursorTimeMs && nextId === cursorEntryId)) {
      // A page that neither completes nor advances cannot be continued; saying
      // so is the honest end. (Nothing is lost: the rows already returned are
      // ingested below.)
      if (rows.length === 0) incompleteReason = 'the mailbox reader returned no page';
      break;
    }
    cursorTimeMs = nextTime;
    cursorEntryId = nextId;
  }

  if (messages.length > 0) {
    const ingested = await ingest(messages);
    created = ingested.created;
    failed = ingested.failed;
    alreadyKnown = ingested.seen - ingested.created;
    createdIds.push(...ingested.createdIds);
  }

  // Read the canonical rows back out of the ledger. Read-by-id (not a re-run of
  // the search) so the answer is exactly the persisted record — the same row the
  // evidence dialog opens and a proposal would cite.
  let communications: Communication[] = [];
  try {
    const ids = messages.map((m) => m.entryId).filter(Boolean);
    const rows = ids.length ? ((await ipc.communication.search({ limit, sinceMs, untilMs })) ?? []) : [];
    const wanted = new Set(ids);
    communications = rows
      .filter((r) => wanted.has(String(r.externalId)))
      .sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
  } catch (e) {
    appWarn('[MailboxSearch]', 'The search found mail but its ledger rows could not be re-read', {
      error: String(e),
    });
  }

  const ok = providerReadOk;

  if (ok && (created > 0 || fetched > 0)) {
    appLog('[MailboxSearch]', 'Mailbox searched', {
      found: fetched,
      created,
      alreadyKnown,
      failed,
      complete,
      windowDays: Math.round((untilMs - sinceMs) / 3_600_000 / 24),
    });
  }

  return {
    ok,
    reason: providerReadOk ? '' : incompleteReason || 'the mailbox could not be searched',
    providerReadOk,
    complete,
    incompleteReason: complete ? '' : incompleteReason,
    found: fetched,
    created,
    alreadyKnown,
    communications,
  };
}

/**
 * The sentence the tool returns. States READ vs STORED vs ANALYSED as three
 * different facts, and never lets a bounded search read as full coverage.
 */
export function renderMailboxSearch(r: MailboxSearchResult, criteria: MailboxSearchCriteria): string {
  const applied = [
    criteria.text ? `text "${criteria.text}"` : null,
    criteria.subject ? `subject "${criteria.subject}"` : null,
    criteria.from ? `from "${criteria.from}"` : null,
  ]
    .filter(Boolean)
    .join(', ');

  if (!r.providerReadOk) {
    return (
      `The mailbox could not be searched (${r.reason}). ` +
      `This is a FAILED read, not "no matches" — nothing can be concluded about whether such a message exists. ` +
      `Nothing was changed.`
    );
  }

  if (r.found === 0) {
    return (
      `The mailbox was searched (${applied}) and returned no message` +
      (r.complete ? ' anywhere in the window.' : ' in the pages that were read.') +
      (r.complete ? '' : ` The walk stopped early: ${r.incompleteReason}.`) +
      ` Nothing was changed.`
    );
  }

  const lines = r.communications.map((row) => {
    const body = String(row.bodyText ?? '').replace(/\s+/g, ' ').trim();
    const excerpt = body.length > 240 ? `${body.slice(0, 240)}…` : body;
    return `• [id:${row.id}] ${new Date(Number(row.timestamp)).toISOString().slice(0, 10)} · ${row.senderName || row.senderEmail || 'unknown sender'}\n    "${row.subject}"\n    ${excerpt}`;
  });

  return (
    `Mailbox search (${applied}): ${r.found} message(s) matched, ` +
    `${r.created} stored for the first time, ${r.alreadyKnown} already on the communications record.\n` +
    `${lines.join('\n')}\n\n` +
    (r.complete
      ? 'Every message in the window that the mailbox could enumerate was walked.'
      : `The walk stopped early (${r.incompleteReason}), so more may exist.`) +
    ` These are READ ONLY and NOT yet interpreted: they are stored as evidence with their [id:…]. ` +
    `Ask for a review, or approve a proposal, to turn any of it into a project change. Nothing was changed.`
  );
}
