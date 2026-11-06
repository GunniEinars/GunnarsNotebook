/**
 * SELECTION — from ranked candidates to the bounded bundle the model sees.
 *
 * The rules this file exists for:
 *
 *   • **Budget allocation, not budget growth.** Explicit targets first; then a
 *     reserved minimum per type the profile names (so 500 tasks cannot crowd
 *     out two critical RFIs); then a competitive fill under per-type caps. The
 *     prompt does not get bigger to make retrieval look better.
 *   • **No type starvation.** A named type with candidates gets its minimum
 *     before any type takes its share; no type may consume the whole bundle.
 *   • **The manifest is what was SUPPLIED.** Only rendered rows become
 *     provenance entries — a section cut for budget is not a source, and a row
 *     the model never saw is never claimed. Open loops (assistant memory, not a
 *     record a document can cite) and turn material (the user's paste) are
 *     rendered with their ids but never become sources.
 *   • **Truncation is stated.** A capped section says so, and an omitted type
 *     is named in the diagnostics and by a one-line marker in the text.
 *   • **Epistemic state survives.** The qualifier the candidate carries
 *     (`observed`, `tentative`) is part of the line — a hedge in the source is
 *     a hedge in the context, and the app never resolves a contradiction.
 *
 * Pure and synchronous: the caller collects (IPC) and ranks; this decides what
 * fits and renders it. Deterministic: same input, byte-identical output.
 */

import { isCompletedTask } from '../taskStatus';
import { encodeEvidenceValue } from './serialize';
import {
  MODEL_GENERATED_MARKER,
  REPORTED_MARKER,
  USER_CONFIRMED_MARKER,
  defaultSourceClass,
  modalityOrUnknown,
  renderSemanticTokens,
} from './vocabulary';
import { DEFAULT_SECTION_TITLES, profileOf } from './profiles';
import { candidateLabel, type RankedEvidence } from './ranking';
import type {
  EvidenceBundle,
  EvidenceDiagnostics,
  EvidenceManifestEntry,
  EvidenceProfile,
  EvidenceQuery,
  EvidenceSection,
  EvidenceSourceType,
} from './types';

/** The `## ` a section heading opens with. */
const HEADER_PREFIX_CHARS = 3;
/** The suffix a capped section heading carries. */
const CAPPED_SUFFIX = " (more exist — this list is capped)";

/** Hard bound on explicitly named rows, so a pasted list cannot blow the budget. */
export const MAX_EXPLICIT_ROWS = 10;

/** The share of the bundle one type may take, absent a profile cap. */
const TYPE_BUDGET_SHARE = 0.45;

export interface SelectEvidenceInput {
  ranked: RankedEvidence[];
  profile: EvidenceProfile;
  query: EvidenceQuery;
  /** Sources that could not be read at all — named honestly in the bundle. */
  unavailable: string[];
}

/**
 * One field of a row, rendered into ONE line of canonical evidence data.
 *
 * The encoding lives in `serialize.ts` — the ONE contract (Phase 3C): every
 * untrusted value is whitespace-collapsed (the Phase 3 rule) and structurally
 * escaped, so a register field can never open a heading, forge an `[id:…]`
 * marker, pass as an epistemic qualifier or emit a line break. The bound stops
 * one title taking a section's budget, and it cuts only between complete
 * escape chunks.
 */
function label(value: unknown, fallback = '', max = 200): string {
  const text = encodeEvidenceValue(value, max);
  return text || fallback;
}

/** A body/excerpt field — same encoding, its own bound. */
function clip(value: unknown, max: number): string {
  return encodeEvidenceValue(value, max);
}

/** ISO day for the MODEL — machine-readable, sortable, unambiguous. */
function dateOf(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  if (typeof value === 'string' && value.trim()) return encodeEvidenceValue(value, 32);
  return '';
}

/**
 * One candidate, one line. The formats are the ones the bundle has always
 * used for the registers (the existing acceptance asserts them); the new types
 * get the same shape and carry their epistemic qualifier in the open.
 */
/**
 * STAGE 5 — the canonical semantic token cluster for one candidate:
 * `[class:…][epistemic][basis:…][currentness:…][modality:…]`, in that fixed
 * order. Application-emitted and therefore raw; source text that looks like a
 * token is escaped upstream (`serialize.ts`) and can never occupy this
 * position. `[reported]`, `[model-generated]` and `[user-confirmed]` are
 * app-owned markers rendered inline by the per-type body.
 */
export function semanticTokens(candidate: RankedEvidence): string {
  return renderSemanticTokens({
    sourceClass: candidate.sourceClass ?? defaultSourceClass(candidate.sourceType),
    epistemic: candidate.epistemic,
    evidenceBasis: candidate.evidenceBasis ?? 'unknown',
    ...(candidate.currentness ? { currentness: candidate.currentness } : {}),
    ...(candidate.modality ? { modality: candidate.modality } : {}),
  });
}

/**
 * One candidate, one line. The formats are the ones the bundle has always
 * used for the registers (the existing acceptance asserts them); the new types
 * get the same shape and carry their epistemic qualifier in the open.
 *
 * STAGE 5 prepends the canonical semantic cluster to every line and inserts the
 * app-owned `[reported]` / `[model-generated]` / `[user-confirmed]` markers
 * where the source's own free text begins — so a model reading the context can
 * tell application state from a source's words from model synthesis.
 */
export function renderEvidenceLine(candidate: RankedEvidence): string {
  const raw = (candidate.raw ?? {}) as Record<string, any>;
  const id = `[id:${candidate.id}]`;
  const inferred = candidate.inferredFlags ?? [];
  const tokens = semanticTokens(candidate);
  const reported = candidate.narrative ? ` ${REPORTED_MARKER}` : '';
  const generated = candidate.modelGenerated ? ` ${MODEL_GENERATED_MARKER}` : '';
  const confirmedByUser = candidate.userConfirmed ? ` ${USER_CONFIRMED_MARKER}` : '';

  switch (candidate.sourceType) {
    case 'task': {
      const due = raw.dueDate ? ` due ${dateOf(raw.dueDate)}` : '';
      const overdue = inferred.includes('overdue') ? ' (overdue)' : '';
      const assignee = raw.assignee ? ` — ${label(raw.assignee)}` : '';
      const completed = isCompletedTask(raw) ? ' (completed)' : '';
      return `- ${tokens}${reported} ${label(raw.title, '(untitled)')} [${label(raw.status, 'todo')}]${due}${overdue}${assignee}${completed} ${id}`;
    }
    case 'risk': {
      const score = Number(raw.riskScore ?? raw.risk_score ?? 0);
      const owner = raw.owner ? ` — owner ${label(raw.owner)}` : '';
      const review = raw.dueDate ? ` review ${dateOf(raw.dueDate)}` : '';
      const mitigation = raw.mitigation ? ` — mitigation: ${clip(raw.mitigation, 120)}` : '';
      const inferredNote = inferred.includes('overdue') ? ' (review overdue)' : '';
      return `- ${tokens} [score ${score}]${reported} ${label(raw.title, '(untitled)')} [${label(raw.status)}]${owner}${review}${inferredNote}${mitigation} ${id}`;
    }
    case 'rfi': {
      const ref = label(raw.rfiNo ?? raw.rfiNumber, 'RFI');
      const subject = label(raw.subject, '(no subject)');
      const due = raw.responseDue ? ` response due ${dateOf(raw.responseDue)}` : '';
      const overdue = inferred.includes('overdue') ? ' (overdue)' : '';
      const question = raw.question ? ` — asks:${reported} ${clip(raw.question, 160)}` : '';
      const answer = raw.answer ? ` — answered:${reported} ${clip(raw.answer, 140)}` : '';
      return `- ${tokens} ${ref} — ${subject} [${label(raw.status)}]${due}${overdue}${question}${answer} ${id}`;
    }
    case 'deliverable': {
      const code = label(raw.code, 'AF');
      const title = label(raw.title, '(untitled)');
      const due = raw.plannedDue ? ` due ${dateOf(raw.plannedDue)}` : '';
      const overdue = inferred.includes('overdue') ? ' (overdue)' : '';
      return `- ${tokens}${reported} ${code} — ${title} [${label(raw.status)}]${due}${overdue} ${id}`;
    }
    case 'event': {
      const date = dateOf(raw.startTime ?? raw.startDate);
      return `- ${tokens} ${date} ${label(raw.title, '(untitled)')} ${id}`;
    }
    case 'meeting_minutes': {
      const data = (raw.data ?? {}) as Record<string, any>;
      const decisions = Array.isArray(data.decisions) ? data.decisions.slice(0, 5) : [];
      const actions = Array.isArray(data.actions) ? data.actions.slice(0, 5) : [];
      return (
        `- ${tokens} ${label(raw.meetingDate || dateOf(raw.createdAt), '')} ${label(raw.title ?? raw.meetingTitle, 'Fundargerð')}` +
        (decisions.length ? ` — decisions:${reported} ${decisions.map((d: any) => clip(d?.text ?? d, 140)).join('; ')}` : '') +
        (actions.length ? ` — actions:${reported} ${actions.map((a: any) => clip(a?.text ?? a, 140)).join('; ')}` : '') +
        ` ${id}`
      );
    }
    case 'communication': {
      // The epistemic qualifier is part of the cluster; the sender + date are
      // what the model needs to weigh the message. `text` is the message's own
      // excerpt chosen by the collector — never the stored model summary.
      const date = dateOf(candidate.timestamp);
      const sender = label(raw.senderName ?? raw.senderEmail, '');
      const kindTag = raw.kind === 'meeting' ? 'Meeting: ' : '';
      const note = candidate.note ? ` ${candidate.note}` : '';
      return `- ${tokens} ${date} ${kindTag}"${label(raw.subject ?? candidate.title, '(no subject)')}"${
        sender ? ` — ${sender}` : ''
      }${note} —${reported} ${clip(candidate.text, 280)} ${id}`;
    }
    case 'note': {
      // A decision is a SAVED NOTE, not an approval: the qualifier says which
      // conservative classification applied, and the body is the note's own
      // words. `reported` is present because a note is user-authored narrative.
      const decision = raw.decision === true;
      const kind = decision ? ' [decision note]' : ' [project note]';
      const excerpt = candidate.text ? ` — ${clip(candidate.text, 240)}` : '';
      return `- ${tokens}${reported}${kind} ${label(candidate.title, '(untitled note)')}${excerpt} ${id}`;
    }
    case 'open_loop': {
      const owner = raw.ownerName ? ` — ${label(raw.ownerName)}` : '';
      const state = raw.state && raw.state !== 'open' ? ` [${label(raw.state)}]` : '';
      const due = raw.dueAt ? ` due ${dateOf(raw.dueAt)}` : '';
      return `- ${tokens}${generated} ${clip(candidate.text || candidate.title, 220)}${state}${owner}${due} ${id}`;
    }
    case 'document': {
      // 3.79.0 — an image source is marked as such. The model can only place a
      // `visual_evidence` block with an id it was SHOWN, and this tag is how it
      // knows which of these ids are photographs; the id itself stays the
      // `[id:…]` contract. The tag is app vocabulary from the document's own
      // type, never model text.
      const kind = String(raw.type ?? raw.docType ?? '').toLowerCase();
      const imageTag = kind === 'image' ? ' [image]' : '';
      const excerpt = candidate.text ? ` — ${clip(candidate.text, 200)}` : '';
      return `- ${tokens}${generated} ${label(candidate.title, '(unnamed)')}${imageTag}${excerpt} ${id}`;
    }
    case 'attachment': {
      // The file's own words are quoted text; the filename, the parent subject
      // and any heading are VALUEs and pass the ONE encoder like every other
      // field. The modality lives in the token cluster (`[modality:…]`), so a
      // model reading a visually-recovered page knows it is not parser text.
      const file = label(raw.fileName ?? candidate.title, '(attachment)', 120);
      const parent = raw.parentSubject ? ` from "${label(raw.parentSubject, '', 120)}"` : '';
      const locator =
        typeof raw.pageNumber === 'number' && raw.pageNumber > 0 ? ` page ${raw.pageNumber}` : '';
      return `- ${tokens}${generated} ${file}${parent}${locator} — ${clip(candidate.text, 300)} ${id}`;
    }
    case 'material':
      return `- ${tokens}${confirmedByUser} ${clip(candidate.text, 240)} ${id}`;
    default:
      // An unrecognised source type must never bypass the contract: its label
      // is encoded exactly like every known type's fields (Phase 3C §67).
      return `- ${tokens} ${encodeEvidenceValue(candidateLabel(candidate), 200)} ${id}`;
  }
}

/**
 * The provenance vocabulary is the APP's entity-type vocabulary, owned by
 * `ARTIFACT_ENTITY_TYPES` in `src-tauri/src/commands/artifacts.rs` — the same
 * list `entity_reference` blocks use. A manifest entry naming a type outside it
 * is refused by Rust at write time ("source manifest entry N names an unknown
 * source type" — found by the Phase 3 native run, not by a fixture).
 *
 * Two of the selector's internal source types are not entity types; they map
 * exactly as the pre-Phase-3 builder mapped them:
 *   meeting_minutes → 'meeting'   (the register is the meeting record)
 *   document        → 'source'    (a notebook document IS a "source")
 * The mapping lives HERE, once, and `evidenceContract.test.ts` reads the Rust
 * constant and fails if these ever stop being members of it.
 */
export const PROVENANCE_SOURCE_TYPE: Partial<Record<EvidenceSourceType, string>> = {
  meeting_minutes: 'meeting',
  document: 'source',
  // Phase 4: an attachment IS evidence of its parent message; the manifest
  // entry carries the parent communication id plus a structured locator
  // (index, filename, format, hash), so the file is addressable without a
  // second source-type vocabulary entering the Rust contract.
  attachment: 'communication',
};

export function provenanceTypeFor(type: EvidenceSourceType): string {
  return PROVENANCE_SOURCE_TYPE[type] ?? type;
}

/**
 * Phase 3.77 — source entries for the manifest, with the attachment LOCATOR
 * aggregated across the chunks that contributed.
 *
 * Every chunk of one attachment is its own candidate (relevance decides which
 * are shown), and they all carry the same (parent message, attachment ordinal,
 * hash) identity. Aggregating HERE means the manifest can answer "which pages,
 * read how?" with one entry per file — the page set and the modality are a
 * property of the contributing evidence, not of whichever chunk happened to be
 * rendered first.
 */
type EvidenceSource = EvidenceSection['sources'][number];

function aggregateSources(candidates: RankedEvidence[]): EvidenceSource[] {
  const out: EvidenceSource[] = [];
  const semanticsOf = (c: RankedEvidence): Partial<EvidenceSource> => ({
    ...(c.narrative ? { note: REPORTED_MARKER } : {}),
    sourceClass: c.sourceClass ?? defaultSourceClass(c.sourceType),
    evidenceBasis: c.evidenceBasis ?? 'unknown',
    ...(c.currentness ? { currentness: c.currentness } : {}),
    ...(c.modality ? { modality: c.modality } : {}),
  });
  const byKey = new Map<
    string,
    { index: number; pages: Set<number>; modalities: Set<string> }
  >();
  for (const c of candidates) {
    const raw = (c.raw ?? {}) as Record<string, any>;
    const isAttachment = c.sourceType === 'attachment' && raw.communicationId;
    if (!isAttachment) {
      out.push({
        sourceType: provenanceTypeFor(c.sourceType),
        sourceId: c.id,
        label: candidateLabel(c),
        ...semanticsOf(c),
      });
      continue;
    }
    const attachment = {
      attachmentIndex: Number(raw.attachmentIndex ?? 0),
      fileName: String(raw.fileName ?? ''),
      format: String(raw.format ?? ''),
      ...(Number(raw.sizeBytes) > 0 ? { sizeBytes: Number(raw.sizeBytes) } : {}),
      ...(raw.contentSha256 ? { contentSha256: String(raw.contentSha256) } : {}),
      ...(Number(raw.pageCount) > 0 ? { pages: Number(raw.pageCount) } : {}),
    };
    const key = `communication:${String(raw.communicationId)}:att${attachment.attachmentIndex}:${attachment.contentSha256 ?? ''}`;
    const existing = byKey.get(key);
    const pages = existing?.pages ?? new Set<number>();
    const modalities = existing?.modalities ?? new Set<string>();
    if (typeof raw.pageNumber === 'number' && raw.pageNumber > 0) pages.add(Number(raw.pageNumber));
    // STAGE 5 fail-closed: an absent or unrecognised raw modality is `unknown`,
    // never coerced to `native_text`. The aggregated locator may only claim a
    // modality a writer actually stamped (or `mixed` when several are present).
    modalities.add(modalityOrUnknown(raw.modality));
    if (existing) {
      existing.pages = pages;
      existing.modalities = modalities;
      continue;
    }
    const entry: EvidenceSource = {
      sourceType: provenanceTypeFor(c.sourceType),
      // An attachment's provenance is its PARENT MESSAGE, not the chunk id.
      sourceId: String(raw.communicationId),
      label: candidateLabel(c),
      attachment,
    };
    byKey.set(key, { index: out.length, pages, modalities });
    out.push(entry);
  }
  // Second pass: stamp the aggregated page set and modality onto each locator.
  for (const [, agg] of byKey) {
    const entry = out[agg.index];
    if (!entry.attachment) continue;
    // STAGE 5 fail-closed: if ANY contributing chunk is `unknown`, the aggregate
    // is `unknown` — a summary may not hide an unstamped source behind `mixed`.
    // Otherwise `mixed` means several DISTINCT stampable modalities were read.
    const modality = agg.modalities.has('unknown')
      ? 'unknown'
      : agg.modalities.size > 1
        ? 'mixed'
        : agg.modalities.size === 1
          ? [...agg.modalities][0]
          : undefined;
    entry.attachment = {
      ...entry.attachment,
      ...(agg.pages.size > 0 ? { pageNumbers: [...agg.pages].sort((a, b) => a - b) } : {}),
      ...(modality ? { modality } : {}),
    };
  }
  return out;
}

/**
 * The marker for a type the BUDGET pushed out — and only that.
 *
 * It used to be printed whenever a profile-named type rendered nothing, always
 * blaming the budget, and an independent-review probe caught it over a bundle
 * using 1,958 of 9,000 characters: the rows had simply not earned a place.
 * Telling the model the budget ran out when it did not is the same class of lie
 * as an empty register that reads as a failed read.
 *
 * The fix is not a better sentence, it is the contract's own scope. §10 asks
 * for this statement in exactly one case — "if a whole type is omitted for
 * budget the bundle says so" — and the relevance case is not that. A type whose
 * rows no signal selected is not missing evidence; it is a register with
 * nothing to say about this request, which is what the bundle already conveys
 * by not listing it. The distinction is kept where it belongs, in
 * `diagnostics.omittedTypes`, which is developer-facing and already records it.
 *
 * Measured, and the reason this is not a wording choice: with every other fix
 * in place, rewording this one line — 5 characters — flipped the live
 * risk-review turn from "document created" to Phase 1 refusing the model's
 * structure, reproducibly (3 runs failed on the reworded line, and a build that
 * differed from 3.72.0 ONLY in this line passed 17/17). App-written prompt
 * prose is load-bearing on a small model; a review corrects a false statement,
 * it does not re-tune the prompt.
 */
function omittedMarker(type: EvidenceSourceType, profile: EvidenceProfile, requested: number): string {
  const title = profile.types[type]?.sectionTitle ?? type;
  return `## ${title}\n(omitted — the context budget was reached; ${requested} item(s) exist)`;
}

/**
 * The title a section takes when it carries a row the user NAMED.
 *
 * "RFIs awaiting a response" is a lie above an ANSWERED RFI the user asked
 * about — the section must describe what it shows. Neutral, still starts with
 * the register's own word so nothing reading the bundle loses its bearings.
 */
const NAMED_SECTION_TITLES: Partial<Record<EvidenceSourceType, string>> = {
  task: 'Tasks named in the request',
  risk: 'Risks named in the request',
  rfi: 'RFIs named in the request',
  deliverable: 'Deliverables named in the request',
  event: 'Calendar items named in the request',
  meeting_minutes: 'Meeting minutes named in the request',
  communication: 'Correspondence named in the request',
  note: 'Project notes named in the request',
  open_loop: 'Unresolved items named in the request',
  document: 'Project documents named in the request',
  material: 'Material supplied in this request',
};

/**
 * The budget plan: which candidates are admitted, per type, before rendering.
 * Explicit rows are unconditionally admitted (bounded); everyone else competes.
 */
function planAdmission(
  ranked: RankedEvidence[],
  profile: EvidenceProfile,
  query: EvidenceQuery,
  lineOf: (candidate: RankedEvidence) => string
): { admitted: Map<EvidenceSourceType, RankedEvidence[]>; explicitCount: number; usedChars: number } {
  const budget = Math.max(600, query.maxChars);
  const typeCap = Math.max(900, Math.round(budget * TYPE_BUDGET_SHARE));
  const explicitIds = new Set(query.explicitTargets.map((t) => t.entityId));

  const admitted = new Map<EvidenceSourceType, RankedEvidence[]>();
  const perTypeChars = new Map<EvidenceSourceType, number>();
  let used = 0;
  let explicitCount = 0;

  /**
   * What this candidate really costs: the line the renderer will produce, plus
   * its newline, plus the section header the first row of a type opens.
   *
   * It was a flat 160 characters, from a `lineChars` map nothing ever wrote to,
   * so the budget was arithmetic over a number unrelated to the bundle. Real
   * lines run from ~90 characters (an event) to well over 1,500 (minutes with
   * five decisions and five actions), and an independent-review probe on a
   * production-shaped project rendered 15,827 characters against the declared
   * 9,000 — 176 % — with nothing downstream to truncate it. Measuring the real
   * line is what makes §10's "budget allocation, not budget growth" true.
   */
  const costOf = (candidate: RankedEvidence): number => {
    if ((admitted.get(candidate.sourceType)?.length ?? 0) > 0) return lineOf(candidate).length + 1;
    // The first row of a type also buys its heading, and the heading's widest
    // form — a section can be renamed for a named row and can gain the "capped"
    // suffix, neither of which is known until rendering. Charging the worst
    // case is what keeps the rendered bundle inside the budget rather than
    // ~4 % over it.
    const policy = profile.types[candidate.sourceType];
    const title = Math.max(
      (policy?.sectionTitle ?? String(candidate.sourceType)).length,
      (NAMED_SECTION_TITLES[candidate.sourceType] ?? '').length
    );
    return lineOf(candidate).length + 1 + HEADER_PREFIX_CHARS + title + CAPPED_SUFFIX.length + 1;
  };

  const admit = (candidate: RankedEvidence, guaranteed: boolean): boolean => {
    const list = admitted.get(candidate.sourceType) ?? [];
    const policy = profile.types[candidate.sourceType];
    const maxRows = policy?.maxRows ?? 10;
    if (list.length >= maxRows) return false;
    const length = costOf(candidate);
    if (!guaranteed) {
      if (used + length > budget) return false;
      if ((perTypeChars.get(candidate.sourceType) ?? 0) + length > typeCap) return false;
    }
    list.push(candidate);
    admitted.set(candidate.sourceType, list);
    used += length;
    perTypeChars.set(candidate.sourceType, (perTypeChars.get(candidate.sourceType) ?? 0) + length);
    return true;
  };

  // Pass 1 — the rows the user named. MUST-INCLUDE, whatever the arithmetic.
  for (const candidate of ranked) {
    if (explicitCount >= MAX_EXPLICIT_ROWS) break;
    if (!explicitIds.has(candidate.id)) continue;
    if (admit(candidate, true)) explicitCount += 1;
  }

  // Pass 2 — reserved minimums, so no type starves.
  //
  // A tiny budget cannot afford eleven reservations. Which types keep their
  // floor when the floors do not all fit is decided by the STRONGEST candidate
  // each type has, not by the order the profile happens to declare them in:
  // once the budget is measured honestly, declaration order spent a 1,200-char
  // bundle on the first six types and left the Krones email — the one piece of
  // correspondence the request was about — with nothing to be admitted with.
  // Profile order still breaks ties, so the arrangement stays deterministic
  // and the anti-starvation guarantee itself is unchanged.
  const reservedCap = budget >= 3000 ? Number.POSITIVE_INFINITY : Math.max(4, Math.floor(budget / 220));
  let reservedCount = 0;
  const profileTypeOrder = new Map(
    (Object.keys(profile.types) as EvidenceSourceType[]).map((type, index) => [type, index])
  );
  const bestScoreOfType = new Map<EvidenceSourceType, number>();
  for (const candidate of ranked) {
    const current = bestScoreOfType.get(candidate.sourceType);
    if (current === undefined || candidate.score > current) bestScoreOfType.set(candidate.sourceType, candidate.score);
  }
  const reservationOrder = (Object.entries(profile.types) as Array<
    [EvidenceSourceType, NonNullable<EvidenceProfile['types'][EvidenceSourceType]>]
  >).sort(
    (a, b) =>
      (bestScoreOfType.get(b[0]) ?? -1) - (bestScoreOfType.get(a[0]) ?? -1) ||
      (profileTypeOrder.get(a[0]) ?? 0) - (profileTypeOrder.get(b[0]) ?? 0)
  );
  for (const [type, policy] of reservationOrder) {
    if (reservedCount >= reservedCap) break;
    const alreadyShown = new Set((admitted.get(type) ?? []).map((c) => c.id));
    // A reserved row is the best row of its type a SIGNAL selected — relevance,
    // materiality, an open obligation. Recency alone outranks a weak signal in
    // the raw score, and a reservation spent on the newest irrelevant task is
    // how "the last seven days" crowds out the work. Rows with no reason at all
    // are the fallback, not the first pick.
    const pool = ranked
      .filter((c) => c.sourceType === type && !alreadyShown.has(c.id))
      .sort((a, b) => (b.reasons.length > 0 ? 1 : 0) - (a.reasons.length > 0 ? 1 : 0) || b.score - a.score);
    for (const candidate of pool) {
      if ((admitted.get(type)?.length ?? 0) >= policy.minRows) break;
      if (reservedCount >= reservedCap) break;
      if (admit(candidate, false)) reservedCount += 1;
    }
  }

  // Pass 3 — competitive fill, in global rank order, of rows SOME signal
  // selected (relevance, anchor, materiality, an explicit name). A row with no
  // reason at all would spend the budget of a tight bundle on filler merely
  // because it is recent; the reservation pass above already guarantees every
  // named type its minimum, so nothing starves by skipping filler.
  for (const candidate of ranked) {
    if (candidate.reasons.length === 0) continue;
    if (explicitIds.has(candidate.id)) continue;
    if ((admitted.get(candidate.sourceType) ?? []).some((c) => c.id === candidate.id)) continue;
    admit(candidate, false);
  }

  // Pass 4 — a last resort, only when NOTHING was admitted: a bundle that is
  // empty tells the model nothing, and one bounded filler row per named type
  // is the least-bad answer to a request the project has no words for.
  if (admitted.size === 0) {
    for (const candidate of ranked.slice(0, 5)) admit(candidate, false);
  }

  return { admitted, explicitCount, usedChars: used };
}

/**
 * Render the admitted plan into sections, text, manifest and diagnostics.
 * `ranked` is needed whole only for counts; the manifest is built from the
 * rendered lines' own candidate provenance.
 */
export function selectEvidence(input: SelectEvidenceInput): EvidenceBundle {
  const { ranked, profile, query, unavailable } = input;
  const explicitIds = new Set(query.explicitTargets.map((t) => t.entityId));
  // One render per candidate, shared between the budget plan and the output:
  // the planner has to price the LINE it is buying, and rendering it twice
  // would let the two drift.
  const renderCache = new Map<string, string>();
  const lineOf = (candidate: RankedEvidence): string => {
    const cached = renderCache.get(candidate.id);
    if (cached !== undefined) return cached;
    const line = renderEvidenceLine(candidate);
    renderCache.set(candidate.id, line);
    return line;
  };
  const { admitted, usedChars: plannedChars } = planAdmission(ranked, profile, query, lineOf);
  const budgetBound = plannedChars >= Math.max(600, query.maxChars) * 0.9;
  const truncatedSections: string[] = [];
  const omittedTypes: string[] = [];
  const explicitHits: string[] = [];
  const anchorHits: string[] = [];
  let inferredMarkers = 0;

  const counts = (candidates: RankedEvidence[], by: 'sourceType' | 'id'): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const c of candidates) {
      const key = by === 'sourceType' ? c.sourceType : c.id;
      out[key] = (out[key] ?? 0) + 1;
    }
    return out;
  };

  // Section order: profile order, then any admitted type the profile does not
  // name. Reading the order from the profile alone meant a candidate outside
  // it — `material`, the user's own paste (§16) — could be admitted to the
  // plan and then never rendered at all, spending budget on a section that
  // does not exist; and `profile.types[type]!` would have thrown on the first
  // such type that did reach the renderer.
  const order = [
    ...(Object.keys(profile.types) as EvidenceSourceType[]),
    ...[...admitted.keys()].filter((type) => !profile.types[type]),
  ];
  const sectionOf = (type: EvidenceSourceType, promoted: boolean): EvidenceSection | null => {
    const candidates = admitted.get(type);
    if (!candidates || candidates.length === 0) return null;
    const policy = profile.types[type] ?? {
      weight: 6,
      minRows: 0,
      maxRows: candidates.length,
      sectionTitle: DEFAULT_SECTION_TITLES[type] ?? String(type),
    };
    const totalOfType = ranked.filter((c) => c.sourceType === type).length;
    const lines = candidates.map((candidate) => {
      const line = lineOf(candidate);
      if (candidate.inferredFlags?.length) inferredMarkers += 1;
      return line;
    });
    return {
      key: type,
      title: promoted ? NAMED_SECTION_TITLES[type] ?? policy.sectionTitle : policy.sectionTitle,
      lines,
      sources: aggregateSources(candidates.filter((c) => c.manifestEligible)),
      truncated: totalOfType > candidates.length,
    };
  };

  const sectionsWithIndex: Array<{ section: EvidenceSection; rank: number; promoted: boolean }> = [];
  order.forEach((type, index) => {
    const promoted = (admitted.get(type) ?? []).some((c) => explicitIds.has(c.id));
    const section = sectionOf(type, promoted);
    if (!section) return;
    sectionsWithIndex.push({ section, rank: index, promoted });
  });
  sectionsWithIndex.sort((a, b) => {
    if (a.promoted !== b.promoted) return a.promoted ? -1 : 1;
    return a.rank - b.rank;
  });

  const lines: string[] = [];
  const manifest: EvidenceManifestEntry[] = [];
  const seen = new Set<string>();
  const at = query.now;

  for (const { section } of sectionsWithIndex) {
    if (section.truncated) truncatedSections.push(section.key);
    const header = `## ${section.title}${section.truncated ? CAPPED_SUFFIX : ''}`;
    lines.push(header);
    for (const line of section.lines) {
      lines.push(line);
    }
    for (const source of section.sources) {
      // Two attachments of ONE message are two provenance facts: the locator is
      // part of the identity, never collapsed into the parent alone.
      const attachmentKey = source.attachment
        ? `:att${source.attachment.attachmentIndex}:${source.attachment.contentSha256 ?? ''}`
        : '';
      const key = `${source.sourceType}:${source.sourceId}${attachmentKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      manifest.push({
        sourceType: source.sourceType,
        sourceId: source.sourceId,
        label: source.label,
        at,
        ...(source.note ? { note: source.note } : {}),
        ...(source.attachment ? { attachment: source.attachment } : {}),
        ...(source.sourceClass ? { sourceClass: source.sourceClass } : {}),
        ...(source.evidenceBasis ? { evidenceBasis: source.evidenceBasis } : {}),
        ...(source.currentness ? { currentness: source.currentness } : {}),
        ...(source.modality ? { modality: source.modality } : {}),
      });
    }
  }

  // A type the BUDGET pushed out is stated in the bundle, so "nothing recorded"
  // and "left out for space" stay distinct (§10). A type whose rows no signal
  // selected is recorded in the diagnostics only — it is a register with nothing
  // to say about this request, and claiming the budget ran out is a false
  // statement in a live prompt (see `omittedMarker`).
  //
  // Phase 3C records a pre-existing budget property here and does NOT change
  // it: these statements are not priced by `planAdmission`, so a tight bundle
  // can render ~100 characters past its declared budget when statements are
  // emitted (measured: 1,007/900 focused, 1,180/900 competitive). Pricing them
  // — by reserving room in `admit()` or by gate-dropping the statements —
  // breaks Phase 3's must-include contract (`t-krones` fell out of its own
  // binding-budget scenario) and §10's "the bundle says so", so both were tried
  // and reverted. What Phase 3C DOES guarantee (its §29) is that the plan
  // prices the FINAL encoded line: encoding can never push an admitted row past
  // the budget it was admitted under.
  for (const type of order) {
    const totalOfType = ranked.filter((c) => c.sourceType === type).length;
    const shown = admitted.get(type)?.length ?? 0;
    if (totalOfType > 0 && shown === 0) {
      omittedTypes.push(type);
      if (budgetBound) lines.push(omittedMarker(type, profile, totalOfType));
    }
  }

  if (unavailable.length > 0) {
    lines.push(`## Could not be read\n- ${unavailable.join(', ')}`);
  }

  /**
   * What a diagnostic line may say about a row: its human REFERENCE where the
   * register has one, and otherwise its type and a counter.
   *
   * These strings go to the in-app log. §18 of the acceptance contract allows
   * counts, type keys, budget figures and human references — "no message
   * bodies, no prompts, no secrets, no project content beyond human
   * references" — and the full candidate label is project content: measured,
   * the line carried an external email's SUBJECT ("RE: M-hús, brunahólfun í
   * kjallara") and an open loop's whole summary sentence naming an outside
   * company. A reference identifies the row without quoting the project.
   */
  const typeCounter = new Map<EvidenceSourceType, number>();
  const diagnosticLabel = (candidate: RankedEvidence): string => {
    const reference = String(candidate.reference ?? '').replace(/\s+/g, ' ').trim();
    if (reference) return reference.slice(0, 40);
    const n = (typeCounter.get(candidate.sourceType) ?? 0) + 1;
    typeCounter.set(candidate.sourceType, n);
    return `${candidate.sourceType} #${n}`;
  };
  for (const candidate of ranked) {
    if (!explicitIds.has(candidate.id)) continue;
    const text = diagnosticLabel(candidate);
    if (!explicitHits.includes(text)) explicitHits.push(text);
  }
  for (const candidate of ranked) {
    if (!candidate.anchorRelated) continue;
    const text = diagnosticLabel(candidate);
    if (!anchorHits.includes(text)) anchorHits.push(text);
  }

  const selectedTotal = [...admitted.values()].reduce((sum, list) => sum + list.length, 0);
  const text = lines.join('\n');
  const diagnostics: EvidenceDiagnostics = {
    profile: profile.id,
    candidates: counts(ranked, 'sourceType'),
    selected: counts([...admitted.values()].flat(), 'sourceType'),
    candidateTotal: ranked.length,
    selectedTotal,
    budgetChars: Math.max(600, query.maxChars),
    // The size of what was actually produced, not a running estimate: the
    // omission markers and the "could not be read" line are part of the bundle
    // the model pays for, and `used` counted neither.
    usedChars: text.length,
    truncatedSections,
    omittedTypes,
    explicitHits,
    anchorHits,
    unavailable,
    inferredMarkers,
  };

  return {
    text,
    manifest,
    sections: sectionsWithIndex.map((x) => x.section),
    unavailable,
    diagnostics,
  };
}

/** Convenience: select with a profile id. */
export function selectForProfile(
  ranked: RankedEvidence[],
  query: EvidenceQuery,
  unavailable: string[] = []
): EvidenceBundle {
  return selectEvidence({ ranked, profile: profileOf(query.profile), query, unavailable });
}
