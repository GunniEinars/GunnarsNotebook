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
 */

import { tauriAdapter } from './tauriAdapter';
import { appLog } from '../store/useLogStore';

const SEEN_KEY = 'gn_inbox_seen_entry_ids_v1';
/** Keep the seen-set bounded; an EntryID is ~70 chars and a mailbox is busy. */
const SEEN_CAP = 800;

export interface InboxMessage {
  entryId: string;
  receivedAt: number;
  receivedText: string;
  senderName: string;
  senderEmail: string;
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

// ── Matching ─────────────────────────────────────────────────────────────────

/**
 * Normalise for comparison: lowercase, and collapse the punctuation that varies
 * between how a project is named and how it is typed in a subject line.
 *
 * The comma matters more than it looks. The real subject is
 * "RE: M-hús, loftræsing í varðveisluhúsi" — with only `-_.` stripped, the
 * abbreviation "m hús" is followed by a comma rather than a space and the match
 * silently fails. That is the exact shape of bug this whole module is at risk
 * of: it looks implemented and matches nothing.
 */
function norm(s: string): string {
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
function projectTokens(name: string): string[] {
  const stop = new Set(['the', 'and', 'for', 'með', 'og', 'í', 'á', 'um', 'við', 'af']);
  return norm(name)
    .split(' ')
    .filter((w) => w.length >= 4 && !stop.has(w));
}

/**
 * "<letter> <word>" shapes in a normalised subject/body — the residue of an
 * abbreviation like "M-hus" once punctuation has been collapsed to a space.
 * Requires 3+ letters after the initial so "a of" and "3 new" cannot match.
 */
const ABBREV_RE = /(?:^|\s)([a-zà-ÿ])\s+([a-zà-ÿ]{3,})(?=\s|$)/g;

export interface ProjectRef {
  id: string;
  name: string;
  projectNr?: string;
}

/**
 * Does this message concern one of these projects?
 *
 * Returns the first match. A message about two projects is rare, and raising it
 * once against the strongest signal beats raising it twice.
 */
export function matchMessageToProject(
  msg: InboxMessage,
  projects: ProjectRef[],
  knownContacts: Map<string, string[]> = new Map()
): InboxMatch | null {
  const haystack = `${norm(msg.subject)} ${norm(msg.body).slice(0, 600)}`;

  for (const p of projects) {
    // 1. Project number — the strongest signal, and how Verkís actually files things.
    const nr = String(p.projectNr ?? '').trim();
    if (nr && nr.length >= 4 && haystack.includes(nr.toLowerCase())) {
      return { message: msg, projectId: p.id, projectName: p.name, matchedOn: `project no. ${nr}` };
    }

    // 2. Full project name.
    const full = norm(p.name);
    if (full.length >= 4 && haystack.includes(full)) {
      return { message: msg, projectId: p.id, projectName: p.name, matchedOn: 'project name' };
    }

    // 3. A distinctive word from the name.
    for (const token of projectTokens(p.name)) {
      if (haystack.includes(token)) {
        return { message: msg, projectId: p.id, projectName: p.name, matchedOn: `"${token}"` };
      }
    }

    // 4. An abbreviation of a compound name, read FROM the message.
    //
    // Real mail says "M-hús", never "Menningarhúsið í Skagafirði". Generating a
    // guess from the token does not work — the abbreviation takes a syllable
    // from the MIDDLE of the compound ("menningar-HÚS-ið"), not the end. So
    // instead: pull "<letter> <word>" shapes out of the message and ask whether
    // any project token both starts with that letter and contains that word.
    for (const [, initial, rest] of haystack.matchAll(ABBREV_RE)) {
      for (const token of projectTokens(p.name)) {
        if (token.length >= 6 && token.startsWith(initial) && token.includes(rest)) {
          return {
            message: msg,
            projectId: p.id,
            projectName: p.name,
            matchedOn: `"${initial}-${rest}" (abbreviation of "${token}")`,
          };
        }
      }
    }

    // 5. The sender already appears in this project's correspondence.
    const senders = knownContacts.get(p.id) ?? [];
    const from = norm(msg.senderEmail) || norm(msg.senderName);
    if (from && senders.some((s) => norm(s) === from)) {
      return {
        message: msg,
        projectId: p.id,
        projectName: p.name,
        matchedOn: `${msg.senderName} already corresponds on this project`,
      };
    }
  }

  return null;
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
}

/**
 * Look for new mail and return only what concerns a live project.
 *
 * Costs no model call — it is string matching over what Outlook already has.
 * Safe to run on a timer.
 */
export async function pollInbox(hoursBack = 6, maxItems = 40): Promise<InboxPollResult> {
  const empty: InboxPollResult = { ok: false, scanned: 0, newMessages: 0, matches: [] };

  let raw: any;
  try {
    raw = await tauriAdapter.invoke<any>('outlook_fetch_inbox', {
      hoursBack,
      maxItems,
      unreadOnly: false,
    });
  } catch (e) {
    return { ...empty, reason: String(e) };
  }

  if (!raw || raw.ok !== true) {
    return { ...empty, reason: raw?.reason ?? 'the Outlook reader returned nothing' };
  }

  const messages: InboxMessage[] = Array.isArray(raw.messages) ? raw.messages : [];
  const seen = loadSeen();
  const fresh = messages.filter((m) => m.entryId && !seen.has(m.entryId));

  if (fresh.length === 0) {
    return { ok: true, scanned: messages.length, newMessages: 0, matches: [] };
  }

  // Projects worth matching against — archived/completed ones only add noise.
  let projects: ProjectRef[] = [];
  try {
    const all = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
    projects = all
      .filter((p) => !['completed', 'archived', 'cancelled'].includes(String(p.status)))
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
  for (const m of fresh) {
    const hit = matchMessageToProject(m, projects, knownContacts);
    if (hit) matches.push(hit);
    // Mark EVERY fresh message seen, matched or not. An unmatched message that
    // stays unseen would be re-evaluated forever.
    seen.add(m.entryId);
  }
  saveSeen(seen);

  if (matches.length > 0) {
    appLog('[InboxWatcher]', `${matches.length} new message(s) concern a live project`, {
      subjects: matches.map((m) => m.message.subject),
    });
  }

  return { ok: true, scanned: messages.length, newMessages: fresh.length, matches };
}

/**
 * The planning-prompt block for mail that just arrived.
 *
 * Carries the sender, subject and a body extract so Atlas can decide what the
 * message MEANS, not merely that it exists — the whole point is that it acts on
 * the content rather than reporting "you have mail".
 */
export function renderInboxMatchesForPrompt(matches: InboxMatch[], projectId: string): string {
  const mine = matches.filter((m) => m.projectId === projectId);
  if (mine.length === 0) return '';

  const lines = mine
    .slice(0, 4)
    .map((m) => {
      const body = String(m.message.body ?? '').slice(0, 300);
      return (
        `  • [${m.message.receivedText}] ${m.message.senderName}` +
        `${m.message.senderEmail ? ` <${m.message.senderEmail}>` : ''} — matched on ${m.matchedOn}\n` +
        `    SUBJECT: ${m.message.subject}\n` +
        `    ${body}` +
        (m.message.hasAttachments ? `\n    ATTACHMENTS: ${m.message.attachments.join(', ')}` : '')
      );
    })
    .join('\n');

  return (
    `\nNEW MAIL SINCE THE LAST CYCLE (${mine.length}):\n${lines}\n` +
    `  ACTION: Decide what each one MEANS for this project, do not just note that it arrived.\n` +
    `  If it answers an outstanding RFI, update_rfi and link_entities it to whatever it affects.\n` +
    `  If it commits you to something, create_task. If it needs a formal answer, create_rfi.\n` +
    `  If it changes cost or programme, say so. Use log_email to put it on the project record.\n` +
    `  If it is routine, ignore it — do NOT log_email every message.`
  );
}
