/**
 * Validation — the gate between "a model read an email" and "the PM is asked to
 * approve a change to a contractual record".
 *
 * Nothing malformed or invented may reach the approval surface (§16). Every rule
 * below is a refusal, and the two failure modes are treated differently on
 * purpose:
 *
 *   - A finding with FABRICATED evidence, an unknown kind, or no evidence at all
 *     is REJECTED. If the model cannot point at words that are actually in the
 *     message, there is nothing to show the PM and nothing to be right about.
 *   - A finding that is real but CANNOT be pinned to a row, or whose date the app
 *     cannot resolve, or whose certainty is a hedge, DEGRADES to information. The
 *     sentence is still worth reading — it just may not become a proposed update.
 *
 * That asymmetry is the same one `taskStatus.ts` and `riskStatus.ts` use: losing a
 * signal is worse than showing one too many, and letting a guess become a write is
 * worse than both.
 *
 * Pure. No IPC, no model. The caller raises proposals from the result.
 */

import { resolveStatus } from '../registerStatus';
import { RFI_STATUSES, RFI_STATUS_ALIASES, isAwaitingResponse } from '../rfiStatus';
import { TASK_STATUSES, TASK_STATUS_ALIASES, isTerminalStatus } from '../taskStatus';
import { resolveCommunicationDate, type ResolvedDate } from './dates';
import { COMMUNICATION_ACTION_CAPABILITIES, type CommunicationActionType } from './capabilities';
import { FINDING_KINDS, PROPOSABLE_FINDING_KINDS, NON_ACTIONABLE_RELATIONS, normalizeRelation } from './types';
import type {
  Certainty,
  CommunicationFinding,
  EntityRelation,
  EntityType,
  FindingKind,
} from './types';
import type { EntityCandidate } from './entityCandidates';
import type { ProposalField } from './proposals';
import { readFindingLoop, type ValidatedLoop } from '../assistant/openLoops';

/** A finding that survived validation, with whatever action it earned. */
export interface ValidatedFinding {
  kind: FindingKind;
  /** What the model actually said, before any downgrade. */
  originalKind: FindingKind;
  entityType?: EntityType;
  entityId?: string;
  entityLabel?: string;
  evidence: string;
  certainty: Certainty;
  /** How the message stands to the entity — `related`, `answers`, `contradicts`… */
  relation: EntityRelation;
  dateText?: string;
  /** `due` | `start` when the register has two dates. */
  dateField?: 'due' | 'start';
  date?: ResolvedDate | null;
  statusText?: string;
  /** The canonical status after validation against the register's vocabulary. */
  status?: string | null;
  title?: string;
  description?: string;
  /** The frozen action, when this finding earned one. */
  action: {
    actionType: CommunicationActionType;
    toolName: string;
    args: Record<string, unknown>;
    field: ProposalField;
    valueKey: string;
  } | null;
  /** Why it is information only — shown to the user, never hidden. */
  infoReason?: string;
  /**
   * The obligation this finding leaves open, when the model stated one and it
   * survived validation. CLEARED when the finding earned an action: the row the
   * action writes is the obligation, and a parallel loop would be a second task
   * system (release Part AD).
   */
  loop: ValidatedLoop | null;
}

export interface ValidateFindingsInput {
  findings: CommunicationFinding[];
  candidates: EntityCandidate[];
  projectId: string;
  /** The communication's full text, for the evidence-containment check. */
  text: string;
  /** The communication's OWN timestamp — the reference for every date. */
  timestamp: number;
}

/** Findings a single communication may produce. A long email is not a register. */
export const MAX_FINDINGS = 6;

/** Shorter than this cannot be checked for containment and is not worth quoting. */
const MIN_EVIDENCE_CHARS = 12;

/** Below this, containment cannot distinguish a quote from a coincidence. */
const EVIDENCE_CHECK_CHARS = 24;

const MAX_TITLE_CHARS = 140;
const MAX_EVIDENCE_CHARS = 400;

/**
 * Wording that makes a statement TENTATIVE, in both languages the app works in.
 *
 * This is the difference between "They expect delivery Friday" and "Delivery is
 * Friday", and between `Samþykkt, að því gefnu að…` and an approval. Real
 * construction correspondence hedges constantly and the hedge is load-bearing:
 * an expected date is not a committed one, and an approval conditional on
 * something is not an approval.
 *
 * Matched on the EVIDENCE the model itself chose, so the model cannot talk its
 * way past it — if you quote the hedge, you get the hedge's certainty. Word
 * boundaries are avoided in favour of plain substring matching on stems, because
 * Icelandic inflects and compounds freely and `\b` is ASCII-only anyway (the
 * lesson `detectRAGQuery` and `inboxWatcher` each learned).
 *
 * Phase 3B widened this list with the phrasings the Phase 3 review found
 * missing (`kemur til greina`, `reynum að`, `gæti verið`, the conditional and
 * lack-of-confirmation forms), each with the bounded grammatical variants the
 * corpus names — plus one bounded NEGATION rule, because the inversion of a
 * hedge is not the hedge: `kemur ekki til greina` and `reynum ekki að` are firm
 * statements. `gæti ekki verið` is the deliberate exception: there the negation
 * belongs to the COMPLEMENT, and the modality still hedges. The one removal is
 * `var að`, which fired on ordinary past-tense constructions
 * (`samþykkt var að opna…`) and was caught as a false tentative by the corpus;
 * the surviving list is all and only what a sentence-level rule can back.
 */
const HEDGE_MARKERS: readonly string[] = [
  // Icelandic
  'stefn',        // stefnum á, stefnt að
  'ætla',         // ætla, ætlað
  'ætla að',      // ætlum að, ætlar að (the person forms the bare stem missed)
  'ætlum að',
  'ætlar að',
  'likleg',       // líklega, líklegt
  'líkleg',
  'ætti',         // ætti að vera
  'kann að',
  'kannski',
  'vonan',        // vonandi
  'vonast',       // vonast til, vonast er til (3sg/3pl and the passive)
  'vonumst',      // við vonumst til — the middle-voice 1pl the bare stem misses
  'vonist',       // þið vonist til
  'að því gefnu',
  'gefn',
  'ef allt gengur',
  'ræðst af',
  'bíð',
  'óviss',
  'virðist',
  'hugsan',
  'mögulega',
  'timabund',     // tímabundið
  'hafi verið',
  // Phase 3B — the L1 gap and its bounded variants
  'til greina',   // kemur/koma/komi/kæmi til greina (the negation is removed first)
  'reynum að',
  'reyna að',
  'reynir að',
  'reyni að',
  'reynt að',
  'reynt verður að',
  'gæti',         // gæti, gætir
  'gætu',         // gætu, gætum
  // Phase 3B — conditional / lack-of-confirmation forms
  'ef samþykki',
  'fer eftir',
  'óljós',
  'óstaðfest',
  'ekki staðfest',
  'ekki verið staðfest',
  'liggur ekki fyrir',
  'ekki liggur fyrir',
  // English
  'expect',
  'hope',
  'aim',
  'intend',
  'probably',
  'possibly',
  'perhaps',
  'maybe',
  'should be',
  'might',
  'may ',
  'could',
  'tentative',
  'provisional',
  'subject to',
  'pending',
  'assuming',
  'if all goes',
  'we believe',
  'as far as',
  'not yet',
  'still waiting',
  'to be confirmed',
  'tbc',
  'tbd',
  'unsure',
];

/**
 * Hedges whose meaning survives a GAP of a few words — the bounded shapes of
 * "not confirmed".
 *
 * `ekki` immediately before `staðfest` covers `ekki staðfest`; the ordinary
 * Icelandic phrasing puts the auxiliary in between (`ekki hefur verið
 * staðfest`, `ekki var staðfest`), which a plain substring cannot see. The gap
 * is bounded at three words and cannot cross sentence punctuation, and it only
 * ever recognises a LACK of confirmation — an affirmative sentence says
 * `hefur verið staðfest` and has no `ekki` for it to find.
 */
const HEDGE_PATTERNS: readonly RegExp[] = [/\bekki(?:\s+\p{L}+){0,3}\s+staðfest/u];

/**
 * Forms that LOOK like a hedge marker but mean its opposite, neutralised
 * before the scan so they can never fire it.
 *
 * Icelandic is V2, so the negator moves: `kemur ekki til greina`, `Ekki kemur
 * til greina` and `kemur aldrei til greina` are one refusal in three word
 * orders, and only the first is contiguous. 3.73.0 neutralised the contiguous
 * form alone and therefore read the other two — both ordinary ways to write
 * a refusal — as the hedge they invert. Measured against the frozen 3.72.1
 * classifier those are false tentatives this phase INTRODUCED, because the
 * markers they fire on are the ones it added.
 *
 * The bound is the shape the `ekki … staðfest` pattern already uses: a few
 * words, punctuation not crossed. `Ekki er víst að föstudagur komi til greina`
 * is four words away and genuinely uncertain, so it is left alone. The
 * replacement rewrites only the marker-forming words and keeps every other
 * character, so a second, independent hedge in the same sentence still fires.
 *
 * `gæti ekki verið` is deliberately absent: there the negation belongs to the
 * COMPLEMENT and the modality still hedges.
 */
const NEGATED_HEDGE_FORMS: ReadonlyArray<readonly [RegExp, (match: string) => string]> = [
  // (kemur) ekki / aldrei … til greina
  [
    /(?:ekki|aldrei)(?:\s+\p{L}+){0,2}\s+til\s+greina/gu,
    (match) => match.replace(/til\s+greina/u, 'tilgreina'),
  ],
  // ekki / aldrei … reyna / reynum / reynir / reyni / reynt að
  [
    /(?:ekki|aldrei)(?:\s+\p{L}+){0,3}\s+reyn\p{L}*\s+að/gu,
    (match) => match.replace(/\s+að$/u, 'ad'),
  ],
];

/**
 * Does this excerpt hedge? Case-insensitive. The Icelandic forms above are
 * listed with their accents, so matching is on the literal text as written.
 *
 * Whitespace is collapsed first, because most of these markers are more than
 * one word and real mail is hard-wrapped: `Við reynum\n að klára` is the same
 * sentence as `Við reynum að klára`, and the raw body is what the certainty
 * guard sees (the model's chosen evidence is quoted verbatim from it). Only
 * whitespace is joined — punctuation survives, so `kemur til.` + a line break +
 * `Greina þarf` still does not read as `til greina`.
 */
export function containsHedging(text: string): boolean {
  let haystack = String(text ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!haystack) return false;
  for (const [pattern, neutralise] of NEGATED_HEDGE_FORMS) {
    haystack = haystack.replace(pattern, neutralise);
  }
  if (HEDGE_MARKERS.some((marker) => haystack.includes(marker))) return true;
  return HEDGE_PATTERNS.some((pattern) => pattern.test(haystack));
}


/**
 * Which statuses an email may legitimately MOVE something to.
 *
 * Not the full vocabulary: the model may read the words "open" or "draft" in an
 * email and propose them back, and a proposal that writes a *less* advanced state
 * than the row already holds is exactly the regression §23 forbids. These are the
 * forward moves a communication can actually establish.
 */
const ALLOWED_RFI_TARGETS: readonly string[] = ['answered', 'closed'];
const ALLOWED_TASK_TARGETS: readonly string[] = ['todo', 'in-progress', 'review', 'blocked', 'done'];

function clamp(value: string, max: number): string {
  const s = String(value ?? '').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Whitespace-insensitive containment, for "is this really a quote from the message". */
function normalizeForContainment(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function candidateById(candidates: EntityCandidate[], entityId: string | undefined): EntityCandidate | null {
  if (!entityId) return null;
  return candidates.find((c) => c.id === entityId) ?? null;
}

/**
 * Validate every finding from one analysis.
 *
 * Returns only findings that either earned an action or are worth showing as
 * information. Rejections are silent to the user but counted by the caller, which
 * logs them — a pipeline that drops most of what a model says must be visible to
 * whoever tunes it.
 */
export function validateFindings(input: ValidateFindingsInput): {
  validated: ValidatedFinding[];
  rejected: number;
} {
  const haystack = normalizeForContainment(input.text);
  const validated: ValidatedFinding[] = [];
  const claimed = new Set<string>();
  let rejected = 0;

  for (const raw of input.findings.slice(0, MAX_FINDINGS * 2)) {
    if (validated.length >= MAX_FINDINGS) break;

    const kind = String(raw?.kind ?? '') as FindingKind;
    if (!FINDING_KINDS.includes(kind)) {
      rejected += 1;
      continue;
    }

    // Evidence is the ONE thing that cannot be missing or invented.
    const evidence = clamp(raw.evidence ?? '', MAX_EVIDENCE_CHARS);
    if (evidence.length < MIN_EVIDENCE_CHARS) {
      rejected += 1;
      continue;
    }
    if (
      evidence.length >= EVIDENCE_CHECK_CHARS &&
      haystack.length > 0 &&
      !haystack.includes(normalizeForContainment(evidence))
    ) {
      // The model paraphrased or made it up. Either way it is not evidence.
      rejected += 1;
      continue;
    }

    // An unrecognised certainty is a HEDGE, never a confirmation.
    const certainty: Certainty = (['confirmed', 'likely', 'watch', 'uncertain'] as const).includes(
      raw.certainty as Certainty,
    )
      ? (raw.certainty as Certainty)
      : 'uncertain';

    // ── The tentative-language guard ────────────────────────────────────────
    //
    // Construction correspondence is full of hedges — "we're aiming for Friday",
    // "should be ready", "probably next week", "approved, provided that…" — and
    // a model asked to produce a `confirmed` finding will supply one from that
    // wording. The failure is silent and expensive: "They expect delivery
    // Friday" becomes "Delivery is Friday" and a date nobody committed to lands
    // on a programme.
    //
    // So the EVIDENCE decides, not the model. If the excerpt the model itself
    // chose contains hedging wording, `confirmed` is downgraded to `likely` —
    // which still permits a proposal (the register gets the update) but stops it
    // being presented as a settled fact. Deliberately one-directional: a
    // confident excerpt is never upgraded, because the model's own hesitancy is
    // information too.
    const certaintyGuarded: Certainty =
      certainty === 'confirmed' && containsHedging(evidence) ? 'likely' : certainty;

    const candidate = candidateById(input.candidates, raw.entityId);
    const entityType: EntityType | undefined = raw.entityType && candidate ? raw.entityType : candidate?.entityType;
    // The relation: the model's word when it is one of ours, otherwise the one
    // its `kind` implies. Never rejected for being unknown — see `normalizeRelation`.
    const relation = normalizeRelation(raw.relation, kind);

    const base: ValidatedFinding = {
      kind,
      originalKind: kind,
      entityType,
      entityId: candidate?.id,
      entityLabel: candidate?.label,
      evidence,
      certainty: certaintyGuarded,
      relation,
      dateText: raw.dateText ? clamp(raw.dateText, 80) : undefined,
      dateField: raw.dateField === 'start' ? 'start' : raw.dateField === 'due' ? 'due' : undefined,
      statusText: raw.statusText ? clamp(raw.statusText, 40) : undefined,
      title: raw.title ? clamp(raw.title, MAX_TITLE_CHARS) : undefined,
      description: raw.description ? clamp(raw.description, 400) : undefined,
      // The bounded loop clause, read against the message's own timestamp. An
      // unrecognised kind drops it (an unrenderable attention item is worse than
      // none); an unrecognised owner degrades to `unknown`; an unresolvable due
      // phrase keeps its words but carries no date.
      loop: readFindingLoop(raw, input.timestamp),
      action: null,
    };

    const degrade = (reason: string): ValidatedFinding => {
      base.kind = PROPOSABLE_FINDING_KINDS.includes(kind) ? 'information_only' : kind;
      base.infoReason = reason;
      return base;
    };

    if (!PROPOSABLE_FINDING_KINDS.includes(kind)) {
      // decision / commitment / schedule_impact / information_only: this is what
      // the message MEANS, and no mutation follows from it.
      validated.push(base);
      continue;
    }

    // ── Relation gate ───────────────────────────────────────────────────────
    //
    // Applies only when there IS an entity to stand in relation to. A message
    // that is merely related to a row, or that WITHDRAWS an earlier statement
    // about it, must not become a proposed update — the register holds the
    // earlier value and a person decides what a retraction means. The finding is
    // kept and shown with its reason; only the action is withheld.
    //
    // A CREATION (`new_action`, `risk_signal`) is deliberately exempt: it has no
    // candidate row, so "is it merely related to X" is not a question it can
    // answer, and asking it would silently drop exactly the findings that add new
    // work. Its guard is its own substance check further down.
    const targetsExistingRow = !!(candidate && entityType);
    if (targetsExistingRow && NON_ACTIONABLE_RELATIONS.includes(relation)) {
      validated.push(
        degrade(
          relation === 'contradicts' || relation === 'supersedes'
            ? `this message ${relation === 'contradicts' ? 'contradicts' : 'supersedes'} what was recorded earlier — it needs a person to decide, it is not an update`
            : 'the message is related to this item but does not change it',
        ),
      );
      continue;
    }

    if (certaintyGuarded === 'watch' || certaintyGuarded === 'uncertain') {
      validated.push(degrade('needs your confirmation before it can be a proposed change'));
      continue;
    }

    // ── Entity requirement ───────────────────────────────────────────────────
    //
    // Only for findings that CHANGE an existing row. `new_action` and
    // `risk_signal` create something that does not exist yet, so demanding a
    // candidate for them would refuse exactly the finding they exist to produce.
    const needsExistingRow =
      kind === 'rfi_answer' ||
      kind === 'deliverable_date_change' ||
      kind === 'task_date_change' ||
      kind === 'task_status_change';
    if (needsExistingRow && (!candidate || !base.entityType)) {
      validated.push(
        degrade('nothing in this project could be matched to it, so there is no update to propose'),
      );
      continue;
    }

    // ── Date resolution (app-owned, never model arithmetic) ──────────────────
    if (kind === 'deliverable_date_change' || kind === 'task_date_change') {
      const date = base.dateText ? resolveCommunicationDate(base.dateText, input.timestamp) : null;
      if (!date) {
        validated.push(degrade(`the date “${base.dateText ?? ''}” could not be read`));
        continue;
      }
      if (date.precision !== 'day') {
        // "early October" is a month, not a delivery date.
        validated.push(degrade(`“${date.matched}” is not a specific day`));
        continue;
      }
      base.date = date;
    }

    // ── Status resolution (register-owned vocabulary, unknown is refused) ────
    if (kind === 'rfi_answer' || kind === 'task_status_change') {
      const vocabulary = kind === 'rfi_answer' ? RFI_STATUSES : TASK_STATUSES;
      const aliases = kind === 'rfi_answer' ? RFI_STATUS_ALIASES : TASK_STATUS_ALIASES;
      const resolved = raw.statusText ? resolveStatus(String(raw.statusText), vocabulary, aliases) : null;
      if (!resolved) {
        validated.push(degrade(`“${base.statusText ?? ''}” is not a status this register uses`));
        continue;
      }
      const allowed = kind === 'rfi_answer' ? ALLOWED_RFI_TARGETS : ALLOWED_TASK_TARGETS;
      if (!allowed.includes(resolved)) {
        validated.push(degrade(`“${resolved}” is not something a message can establish`));
        continue;
      }
      // An RFI that is no longer awaiting a response cannot be "answered" by an
      // email — that is the §23 regression, caught before a proposal exists.
      // `isAwaitingResponse` takes a ROW (`{ status }`), not a bare string: it
      // reads `rfi?.status`, so handing it the status itself silently answers
      // "no, nothing is awaiting" for every row and would refuse every proposal.
      if (kind === 'rfi_answer' && candidate?.status && !isAwaitingResponse({ status: candidate.status })) {
        validated.push(degrade(`it is already ${candidate.status}`));
        continue;
      }
      if (kind === 'task_status_change' && candidate?.status && isTerminalStatus(candidate.status)) {
        validated.push(degrade(`the task is already ${candidate.status}`));
        continue;
      }
      base.status = resolved;
    }

    // ── Non-entity findings must carry their own substance ───────────────────
    if ((kind === 'new_action' || kind === 'risk_signal') && !base.title) {
      validated.push(degrade('no subject could be read for a new item'));
      continue;
    }
    if (kind === 'risk_signal' && base.title && base.title.trim().length < 5) {
      validated.push(degrade('the subject was too short to raise as a risk'));
      continue;
    }

    // ── One action per row + field ───────────────────────────────────────────
    const action = buildAction(kind, base, input.projectId);
    if (!action) {
      validated.push(degrade('nothing actionable could be built from it'));
      continue;
    }
    // The identity of "the same action": for an UPDATE it is the row and field;
    // for a CREATION there is no row yet, so it is the heading itself. Keying
    // both the same way collapsed every second creation onto the first one's key
    // and dropped it silently, which is how a message asking for two pieces of
    // work produced one task.
    const claim = base.entityId
      ? `${action.field}|${base.entityType}:${base.entityId}`
      : `${action.actionType}|${(base.title ?? '').toLowerCase()}`;
    if (claimed.has(claim)) continue;
    claimed.add(claim);
    base.action = action;
    // The action IS the representation of this obligation now — a loop beside
    // it would be the parallel task system the release forbids.
    base.loop = null;
    validated.push(base);
  }

  return { validated, rejected };
}

/**
 * Map a validated finding onto a canonical tool call — through the code-owned
 * capability table, never a model-supplied tool name.
 *
 * Takes no candidate: the identifying work (which row, and whether it is still in
 * a state the change makes sense for) is done before this is reached, and a
 * CREATION has no candidate by definition.
 */
function buildAction(
  kind: FindingKind,
  finding: ValidatedFinding,
  projectId: string,
): ValidatedFinding['action'] {
  switch (kind) {    case 'rfi_answer': {
      const actionType: CommunicationActionType = 'mark_rfi_answered';
      const args = COMMUNICATION_ACTION_CAPABILITIES[actionType].build({
        projectId,
        entityId: finding.entityId,
        status: finding.status,
        evidence: finding.evidence,
      });
      return args
        ? { actionType, toolName: 'update_rfi', args, field: 'status', valueKey: String(finding.status) }
        : null;
    }
    case 'deliverable_date_change': {
      const actionType: CommunicationActionType = 'update_deliverable_date';
      const args = COMMUNICATION_ACTION_CAPABILITIES[actionType].build({
        projectId,
        entityId: finding.entityId,
        dateMs: finding.date?.ms,
        dateField: finding.dateField,
        evidence: finding.evidence,
      });
      return args
        ? {
            actionType,
            toolName: 'update_deliverable',
            args,
            field: finding.dateField === 'start' ? 'plannedStart' : 'plannedDue',
            valueKey: finding.date?.iso ?? '',
          }
        : null;
    }
    case 'task_date_change': {
      const actionType: CommunicationActionType = 'update_task_date';
      const args = COMMUNICATION_ACTION_CAPABILITIES[actionType].build({
        projectId,
        entityId: finding.entityId,
        dateMs: finding.date?.ms,
        dateField: finding.dateField,
        evidence: finding.evidence,
      });
      return args
        ? {
            actionType,
            toolName: 'update_task',
            args,
            field: finding.dateField === 'start' ? 'startDate' : 'dueDate',
            valueKey: finding.date?.iso ?? '',
          }
        : null;
    }
    case 'task_status_change': {
      const actionType: CommunicationActionType = 'update_task_status';
      const args = COMMUNICATION_ACTION_CAPABILITIES[actionType].build({
        projectId,
        entityId: finding.entityId,
        status: finding.status,
        evidence: finding.evidence,
      });
      return args
        ? { actionType, toolName: 'update_task', args, field: 'status', valueKey: String(finding.status) }
        : null;
    }
    case 'new_action': {
      const actionType: CommunicationActionType = 'create_task';
      const args = COMMUNICATION_ACTION_CAPABILITIES[actionType].build({
        projectId,
        title: finding.title,
        description: finding.description || `From an email: “${finding.evidence}”`,
        dateMs: finding.date?.ms ?? null,
        evidence: finding.evidence,
      });
      return args
        ? { actionType, toolName: 'create_task', args, field: 'title', valueKey: finding.title?.toLowerCase() ?? '' }
        : null;
    }
    case 'risk_signal': {
      const actionType: CommunicationActionType = 'create_risk';
      const args = COMMUNICATION_ACTION_CAPABILITIES[actionType].build({
        projectId,
        title: finding.title,
        description: finding.description || `From an email: “${finding.evidence}”`,
        evidence: finding.evidence,
      });
      return args
        ? { actionType, toolName: 'create_risk', args, field: 'title', valueKey: finding.title?.toLowerCase() ?? '' }
        : null;
    }
    default:
      return null;
  }
}
