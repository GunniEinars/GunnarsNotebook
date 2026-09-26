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
import { profileOf } from './profiles';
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

function clip(value: unknown, max: number): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function label(value: unknown, fallback = ''): string {
  const text = String(value ?? '').trim();
  return text || fallback;
}

/** ISO day for the MODEL — machine-readable, sortable, unambiguous. */
function dateOf(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 32);
  return '';
}

/**
 * One candidate, one line. The formats are the ones the bundle has always
 * used for the registers (the existing acceptance asserts them); the new types
 * get the same shape and carry their epistemic qualifier in the open.
 */
export function renderEvidenceLine(candidate: RankedEvidence): string {
  const raw = (candidate.raw ?? {}) as Record<string, any>;
  const id = `[id:${candidate.id}]`;
  const inferred = candidate.inferredFlags ?? [];

  switch (candidate.sourceType) {
    case 'task': {
      const due = raw.dueDate ? ` due ${dateOf(raw.dueDate)}` : '';
      const overdue = inferred.includes('overdue') ? ' (overdue)' : '';
      const assignee = raw.assignee ? ` — ${label(raw.assignee)}` : '';
      const completed = isCompletedTask(raw) ? ' (completed)' : '';
      return `- ${label(raw.title, '(untitled)')} [${label(raw.status, 'todo')}]${due}${overdue}${assignee}${completed} ${id}`;
    }
    case 'risk': {
      const score = Number(raw.riskScore ?? raw.risk_score ?? 0);
      const owner = raw.owner ? ` — owner ${label(raw.owner)}` : '';
      const review = raw.dueDate ? ` review ${dateOf(raw.dueDate)}` : '';
      const mitigation = raw.mitigation ? ` — mitigation: ${clip(raw.mitigation, 120)}` : '';
      const inferredNote = inferred.includes('overdue') ? ' (review overdue)' : '';
      return `- [score ${score}] ${label(raw.title, '(untitled)')} [${label(raw.status)}]${owner}${review}${inferredNote}${mitigation} ${id}`;
    }
    case 'rfi': {
      const ref = label(raw.rfiNo ?? raw.rfiNumber, 'RFI');
      const subject = label(raw.subject, '(no subject)');
      const due = raw.responseDue ? ` response due ${dateOf(raw.responseDue)}` : '';
      const overdue = inferred.includes('overdue') ? ' (overdue)' : '';
      const question = raw.question ? ` — asks: ${clip(raw.question, 160)}` : '';
      const answer = raw.answer ? ` — answered: ${clip(raw.answer, 140)}` : '';
      return `- ${ref} — ${subject} [${label(raw.status)}]${due}${overdue}${question}${answer} ${id}`;
    }
    case 'deliverable': {
      const code = label(raw.code, 'AF');
      const title = label(raw.title, '(untitled)');
      const due = raw.plannedDue ? ` due ${dateOf(raw.plannedDue)}` : '';
      const overdue = inferred.includes('overdue') ? ' (overdue)' : '';
      return `- ${code} — ${title} [${label(raw.status)}]${due}${overdue} ${id}`;
    }
    case 'event': {
      const date = dateOf(raw.startTime ?? raw.startDate);
      return `- ${date} ${label(raw.title, '(untitled)')} ${id}`;
    }
    case 'meeting_minutes': {
      const data = (raw.data ?? {}) as Record<string, any>;
      const decisions = Array.isArray(data.decisions) ? data.decisions.slice(0, 5) : [];
      const actions = Array.isArray(data.actions) ? data.actions.slice(0, 5) : [];
      return (
        `- ${label(raw.meetingDate || dateOf(raw.createdAt), '')} ${label(raw.title ?? raw.meetingTitle, 'Fundargerð')}` +
        (decisions.length ? ` — decisions: ${decisions.map((d: any) => clip(d?.text ?? d, 140)).join('; ')}` : '') +
        (actions.length ? ` — actions: ${actions.map((a: any) => clip(a?.text ?? a, 140)).join('; ')}` : '') +
        ` ${id}`
      );
    }
    case 'communication': {
      // The epistemic qualifier is part of the line: a hedged message must stay
      // hedged in the context, and the sender + date are what the model needs
      // to weigh it. `text` is the summary-or-excerpt chosen by the collector.
      const date = dateOf(candidate.timestamp);
      const sender = label(raw.senderName ?? raw.senderEmail, '');
      const kindTag = raw.kind === 'meeting' ? 'Meeting: ' : '';
      const note = candidate.note ? ` ${candidate.note}` : '';
      return `- [${candidate.epistemic}] ${date} ${kindTag}"${label(raw.subject ?? candidate.title, '(no subject)')}"${
        sender ? ` — ${sender}` : ''
      }${note} — ${clip(candidate.text, 280)} ${id}`;
    }
    case 'open_loop': {
      const owner = raw.ownerName ? ` — ${label(raw.ownerName)}` : '';
      const state = raw.state && raw.state !== 'open' ? ` [${label(raw.state)}]` : '';
      const due = raw.dueAt ? ` due ${dateOf(raw.dueAt)}` : '';
      return `- ${clip(candidate.text || candidate.title, 220)}${state}${owner}${due} ${id}`;
    }
    case 'document': {
      const excerpt = candidate.text ? ` — ${clip(candidate.text, 200)}` : '';
      return `- ${label(candidate.title, '(unnamed)')}${excerpt} ${id}`;
    }
    case 'material':
      return `- ${clip(candidate.text, 240)} ${id}`;
    default:
      return `- ${candidateLabel(candidate)} ${id}`;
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
};

export function provenanceTypeFor(type: EvidenceSourceType): string {
  return PROVENANCE_SOURCE_TYPE[type] ?? type;
}

/** A one-line marker for a type that had candidates but lost the budget. */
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
  query: EvidenceQuery
): { admitted: Map<EvidenceSourceType, RankedEvidence[]>; explicitCount: number } {
  const budget = Math.max(600, query.maxChars);
  const typeCap = Math.max(900, Math.round(budget * TYPE_BUDGET_SHARE));
  const explicitIds = new Set(query.explicitTargets.map((t) => t.entityId));

  const admitted = new Map<EvidenceSourceType, RankedEvidence[]>();
  const lineChars = new Map<string, number>();
  const perTypeChars = new Map<EvidenceSourceType, number>();
  let used = 0;
  let explicitCount = 0;

  const admit = (candidate: RankedEvidence, guaranteed: boolean): boolean => {
    const list = admitted.get(candidate.sourceType) ?? [];
    const policy = profile.types[candidate.sourceType];
    const maxRows = policy?.maxRows ?? 10;
    if (list.length >= maxRows) return false;
    const length = lineChars.get(candidate.id) ?? 160;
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

  // Pass 2 — reserved minimums, in profile order, so no type starves.
  //
  // A tiny budget cannot afford eleven reservations; the floors scale down so
  // the FIRST-named types keep their place and the rest compete. Above ~3,000
  // characters every named type gets its floor.
  const reservedCap = budget >= 3000 ? Number.POSITIVE_INFINITY : Math.max(4, Math.floor(budget / 220));
  let reservedCount = 0;
  for (const [type, policy] of Object.entries(profile.types) as Array<
    [EvidenceSourceType, NonNullable<EvidenceProfile['types'][EvidenceSourceType]>]
  >) {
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

  return { admitted, explicitCount };
}

/**
 * Render the admitted plan into sections, text, manifest and diagnostics.
 * `ranked` is needed whole only for counts; the manifest is built from the
 * rendered lines' own candidate provenance.
 */
export function selectEvidence(input: SelectEvidenceInput): EvidenceBundle {
  const { ranked, profile, query, unavailable } = input;
  const explicitIds = new Set(query.explicitTargets.map((t) => t.entityId));
  const { admitted } = planAdmission(ranked, profile, query);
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

  // Section order: profile order, with sections that contain an explicit
  // target promoted to the front (stable within each group).
  const order = Object.keys(profile.types) as EvidenceSourceType[];
  const sectionOf = (type: EvidenceSourceType, promoted: boolean): EvidenceSection | null => {
    const candidates = admitted.get(type);
    if (!candidates || candidates.length === 0) return null;
    const policy = profile.types[type]!;
    const totalOfType = ranked.filter((c) => c.sourceType === type).length;
    const lines = candidates.map((candidate) => {
      const line = renderEvidenceLine(candidate);
      if (candidate.inferredFlags?.length) inferredMarkers += 1;
      return line;
    });
    return {
      key: type,
      title: promoted ? NAMED_SECTION_TITLES[type] ?? policy.sectionTitle : policy.sectionTitle,
      lines,
      sources: candidates
        .filter((c) => c.manifestEligible)
        .map((c) => ({ sourceType: provenanceTypeFor(c.sourceType), sourceId: c.id, label: candidateLabel(c) })),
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
  let used = 0;

  for (const { section } of sectionsWithIndex) {
    if (section.truncated) truncatedSections.push(section.key);
    const header = `## ${section.title}${section.truncated ? ' (more exist — this list is capped)' : ''}`;
    lines.push(header);
    used += header.length + 1;
    for (const line of section.lines) {
      lines.push(line);
      used += line.length + 1;
    }
    for (const source of section.sources) {
      const key = `${source.sourceType}:${source.sourceId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      manifest.push({ sourceType: source.sourceType, sourceId: source.sourceId, label: source.label, at });
    }
  }

  // A profile-named type with candidates that rendered nothing is stated, not
  // silently absent — "nothing recorded" and "left out" must stay distinct.
  for (const type of order) {
    const totalOfType = ranked.filter((c) => c.sourceType === type).length;
    const shown = admitted.get(type)?.length ?? 0;
    if (totalOfType > 0 && shown === 0) {
      omittedTypes.push(type);
      lines.push(omittedMarker(type, profile, totalOfType));
    }
  }

  if (unavailable.length > 0) {
    lines.push(`## Could not be read\n- ${unavailable.join(', ')}`);
  }

  for (const candidate of ranked) {
    if (!explicitIds.has(candidate.id)) continue;
    const already = explicitHits.includes(candidateLabel(candidate));
    if (!already) explicitHits.push(candidateLabel(candidate));
  }
  for (const candidate of ranked) {
    if (!candidate.anchorRelated) continue;
    const labelText = candidateLabel(candidate);
    if (!anchorHits.includes(labelText)) anchorHits.push(labelText);
  }

  const selectedTotal = [...admitted.values()].reduce((sum, list) => sum + list.length, 0);
  const diagnostics: EvidenceDiagnostics = {
    profile: profile.id,
    candidates: counts(ranked, 'sourceType'),
    selected: counts([...admitted.values()].flat(), 'sourceType'),
    candidateTotal: ranked.length,
    selectedTotal,
    budgetChars: Math.max(600, query.maxChars),
    usedChars: used,
    truncatedSections,
    omittedTypes,
    explicitHits,
    anchorHits,
    unavailable,
    inferredMarkers,
  };

  return {
    text: lines.join('\n'),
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
