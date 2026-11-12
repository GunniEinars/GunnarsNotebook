/**
 * Review aids for communication proposals.
 *
 * These are SIGNALS, never authority. A proposal still executes through the ONE
 * executor, `wasApplied()` and the register's own guards. The 3.79.51 acceptance
 * produced 55 proposals of which a manual audit found duplicates of existing
 * rows, paraphrase duplicates of each other, and questions already answered by a
 * later thread reply. The application cannot decide those semantically — but it
 * CAN put the evidence in front of the person who is deciding:
 *
 *   • an existing open row whose title is close to a proposed creation;
 *   • a later message in the same thread, which may already answer the source.
 *
 * Neither function suppresses anything. Silent suppression of a distinct
 * creation is exactly the failure 3.79.51 fixed (44 legitimate proposals were
 * expired as "superseded"), so the human keeps the decision and the deterministic
 * signal only makes it cheaper to see.
 */

import type { AtlasActionProposal, Communication } from '../bindings';
import { isOpenRisk } from '../riskStatus';
import { isOpenTask } from '../taskStatus';

export interface ExistingRecordHint {
  kind: 'task' | 'risk';
  id: string;
  title: string;
  /** 0..1 lexical similarity; shown only when it clears the conservative floor. */
  score: number;
}

export interface LaterReplyHint {
  id: string;
  timestamp: number;
  sender: string;
  subject: string;
}

export interface SimilarProposalHint {
  id: string;
  title: string;
  score: number;
  /** True when both proposals quote the SAME evidence sentence. */
  sameEvidence: boolean;
}

/** A conservative floor: a weak token overlap is not worth a warning. */
export const POSSIBLE_DUPLICATE_FLOOR = 0.34;

const STOP_WORDS = new Set(
  (
    'og ad vid their sem a i ur er um en the of to and for with on at from this that is are be as by ' +
    'or an not no fyrir ad vid their sem a i ur er um en thad thessa thetta skal tharf verdur vera gera ' +
    'gert ser sinn sin sitt med til fra af eftir milli yfir undir hja svo hvad hver hvernig hvenaer hvar ' +
    'hvers vegna g9 g9b olgerdin olgerd'
  ).split(/\s+/)
);

/** Lower-case letters/digits only, with Icelandic letters kept. */
export function normalizeProposalText(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]/g, '');
}

/**
 * Six-character prefixes make simple Icelandic inflection collapse without a
 * stemmer: `steypa`/`steypu`/`steypt` become the same token, while unrelated
 * words that merely start alike are still unlikely to share a set.
 */
function tokens(value: unknown): Set<string> {
  const normalized = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ');
  const out = new Set<string>();
  for (const word of normalized.split(/\s+/)) {
    if (word.length < 4 || STOP_WORDS.has(word)) continue;
    out.add(word.slice(0, 6));
  }
  return out;
}

export function proposalTitleSimilarity(a: unknown, b: unknown): number {
  const left = normalizeProposalText(a);
  const right = normalizeProposalText(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  const union = ta.size + tb.size - shared;
  const jaccard = union > 0 ? shared / union : 0;
  const containment = shared / Math.min(ta.size, tb.size);
  // Exact title equality is the strongest signal; otherwise reward containment
  // ("Innmæling á eldri tengingu" vs the same plus "og þykkt plötu").
  return Math.max(jaccard, containment * 0.8);
}

function parseTitle(proposal: AtlasActionProposal): string {
  try {
    const args = JSON.parse(proposal.toolArgs || '{}');
    return String(args.title ?? args.subject ?? '').trim();
  } catch {
    return '';
  }
}

/**
 * The ONE existing open row a proposed CREATION would duplicate, if any.
 * Updates have a target already and are shown against that row.
 */
export function findPossibleExistingRecord(
  proposal: AtlasActionProposal,
  tasks: Array<Record<string, any>>,
  risks: Array<Record<string, any>>,
): ExistingRecordHint | null {
  if (proposal.toolName !== 'create_task' && proposal.toolName !== 'create_risk') return null;
  const title = parseTitle(proposal);
  if (!title) return null;

  const isTask = proposal.toolName === 'create_task';
  const rows = (isTask ? tasks : risks).filter((row) => {
    const status = String(row?.status ?? '');
    return isTask ? isOpenTask({ status }) : isOpenRisk({ status });
  });

  let best: ExistingRecordHint | null = null;
  for (const row of rows) {
    const candidate = String(row?.title ?? '').trim();
    if (!candidate) continue;
    const score = proposalTitleSimilarity(title, candidate);
    if (score < POSSIBLE_DUPLICATE_FLOOR) continue;
    if (!best || score > best.score) {
      best = {
        kind: isTask ? 'task' : 'risk',
        id: String(row?.id ?? ''),
        title: candidate,
        score,
      };
    }
  }
  return best;
}

/**
 * A sibling PENDING proposal that describes the same creation.
 *
 * The 3.79.51 audit found seven groups of paraphrases raised from one thread
 * ("send Rönning the inquiry" four times, one demolition action three times).
 * They are not duplicates by dedupe key — deliberately, because a distinct
 * title must never be silently expired — so the review has to show them. Same
 * evidence is the strongest signal; title overlap catches the rest.
 */
export function findSimilarPendingProposal(
  proposal: AtlasActionProposal,
  all: AtlasActionProposal[],
): SimilarProposalHint | null {
  const kind = proposal.toolName.startsWith('create_task')
    ? 'task'
    : proposal.toolName.startsWith('create_risk')
      ? 'risk'
      : null;
  if (!kind) return null;
  const title = parseTitle(proposal);
  const evidence = normalizeProposalText(proposal.evidenceText);
  let best: SimilarProposalHint | null = null;
  for (const other of all) {
    if (other.id === proposal.id) continue;
    if (String(other.projectId ?? '') !== String(proposal.projectId ?? '')) continue;
    if (!other.toolName.startsWith(`create_${kind}`)) continue;
    if (other.status !== 'pending' && other.status !== 'deferred') continue;
    const otherTitle = parseTitle(other);
    const score = proposalTitleSimilarity(title, otherTitle);
    const otherEvidence = normalizeProposalText(other.evidenceText);
    const sameEvidence = evidence.length >= 20 && evidence === otherEvidence;
    const effective = sameEvidence ? Math.max(score, 0.9) : score;
    if (effective < POSSIBLE_DUPLICATE_FLOOR) continue;
    if (!best || effective > best.score) {
      best = {
        id: other.id,
        title: otherTitle,
        score: effective,
        sameEvidence,
      };
    }
  }
  return best;
}

/**
 * The newest LATER sibling in the source message's thread.
 *
 * A later reply may answer the question this proposal was raised from; the
 * review surface shows it rather than guessing whether it settles the matter.
 */
export function findLaterThreadReply(
  proposal: AtlasActionProposal,
  communications: Communication[],
): LaterReplyHint | null {
  const sourceId = String(proposal.sourceCommunicationId ?? '');
  if (!sourceId) return null;
  const source = communications.find((c) => c.id === sourceId);
  if (!source?.threadId) return null;
  let best: Communication | null = null;
  for (const candidate of communications) {
    if (candidate.id === source.id) continue;
    if (candidate.threadId !== source.threadId) continue;
    if (candidate.timestamp <= source.timestamp) continue;
    if (!best || candidate.timestamp > best.timestamp) best = candidate;
  }
  if (!best) return null;
  return {
    id: best.id,
    timestamp: best.timestamp,
    sender: best.senderName || best.senderEmail || '',
    subject: best.subject || '',
  };
}
