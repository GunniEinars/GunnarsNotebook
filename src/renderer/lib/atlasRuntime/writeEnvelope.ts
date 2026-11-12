/**
 * How far does ONE request authorise the model to go?
 *
 * Reported live and replayed in this repository's incident log: the user names
 * ONE thing — "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR" — and
 * the model decides to touch more. In the worst recorded case it reached for
 * `create_rfi` on a close-shaped request; on other turns an RFI write carries a
 * follow-up `create_task` the user never asked for. The app's per-call guards
 * (`resolveWriteTarget`, `wasApplied`, project scope) protect the ROW that was
 * targeted; nothing protected the SET of operations.
 *
 * This module derives a deterministic WRITE AUTHORITY ENVELOPE from the user's
 * own message and refuses a write that lies outside it:
 *
 *   • which registers the request names — `REGISTERS` owns the vocabulary, so a
 *     new register tool joins its register with no second edit here;
 *   • which write KINDS the language settled — `intent.writeKind` already knows
 *     that "lokaðu" cannot mean create and "búðu til" cannot mean update;
 *   • how MANY references the user named, for the row-identity check.
 *
 * The asymmetry is the same one `atlasRuntime/intent.ts` uses everywhere: an
 * unclassifiable message WIDENS rather than narrows. A request with no write
 * signal, no recognisable register, or a compound ask ("lokaðu RFI-004 og búðu
 * til verkþátt") is unrestricted — starving the model of a tool the user did ask
 * for is a silent, total failure, and refusing a legitimate compound request is
 * worse than the extra write it would have prevented.
 *
 * What it does NOT do:
 *   • it does not resolve rows (`targetResolution.ts` owns that);
 *   • it does not decide project scope (`projectScope` owns that);
 *   • it does not replace the review-turn veto (`turnPolicy.ts`).
 *
 * Pure: no IPC, no store, no model.
 */

import { toolGroupKey } from '../toolCatalog';
import { isWriteOperationName } from '../writePredicate';
import {
  CLAIMED_GROUP_KEYS,
  classifyTurn,
  extractReferences,
  groupKeysFor,
  isMissionCommand,
  isWatchCommand,
  scanPersistenceProhibitions,
  type RegisterId,
  type TurnIntent,
} from './intent';
import { findExplicitWriteCandidates } from './writeBasis';
import { ownWords } from './quotedSpans';
import { ICELANDIC_ENVELOPE_WRITE_STEMS, findWriteOccurrences } from './writeLanguage';

export type EnvelopeWriteKind = 'create' | 'update' | 'delete';

export interface WriteAuthorityEnvelope {
  /** Registers the message itself names. */
  registers: Set<RegisterId>;
  /** Group keys those registers authorise. */
  groupKeys: Set<string>;
  /** The write kinds the language settled. Empty = not settled. */
  kinds: Set<EnvelopeWriteKind>;
  /** Row references named verbatim, e.g. RFI-004. */
  references: string[];
  /** `all`/`every`/two references — an explicit multi-target request. */
  plurality: 'unknown' | 'single' | 'bulk';
  /**
   * True when the request cannot narrow: no write signal, no register, or an
   * explicit multi-operation ask. Callers MUST allow everything in this case.
   */
  unrestricted: boolean;
  /**
   * Registers the user explicitly put off-limits ("…but don't change any
   * tasks"). Enforced even when `unrestricted` — a prohibition is the one
   * authority signal that must never be widened away.
   */
  forbidden?: Set<RegisterId>;
  forbiddenGroupKeys?: Set<string>;
  /**
   * Document operations the user explicitly put off-limits ("Búðu til drög en
   * ekki birtu hana."). Per-OP, deliberately not the artifact group: a publish
   * prohibition must refuse the publish and keep the create the same sentence
   * asked for. Enforced even when `unrestricted` (3.79.5).
   */
  forbiddenDocumentOps?: Set<'create' | 'edit' | 'publish'>;
  /**
   * 3.80 — the request provably asks for NO change (a prohibition, a past-action
   * question or an advisory/counterfactual question). Enforced BEFORE every
   * other rule, including `unrestricted`: a negated request that named no
   * register used to widen to unrestricted, which authorised exactly the write
   * it forbade. One boolean, read from the SAME `classifyTurn` verdict the
   * router and the tool subset use.
   */
  noWrite?: boolean;
  /**
   * Stage 3 — the request asks for PROPOSALS ("leggðu til þrjú RFI" / "suggest
   * three RFIs"), not for records to be created. Like `noWrite`, enforced before
   * every other rule including `unrestricted`: a proposal turn authorises ZERO
   * canonical writes, so a model that emits `create_rfi` anyway is refused. The
   * proposal tool itself (`propose_canonical_records`) is a READ and is not
   * judged here; only a LATER, explicit create instruction authorises rows.
   */
  proposalOnly?: boolean;
  /**
   * A DOCUMENT turn (3.69.1): the document operations the request asked for.
   * Present only then; an artifact write outside it is refused, and the
   * name-allowance does not apply (material pasted into the turn is not the
   * user naming a row to change).
   */
  documentOps?: Set<'create' | 'edit' | 'publish'>;
}

/**
 * What the capability router settled, handed to the envelope so ONE
 * classification governs the turn (3.69.1). Without it, "Publish this and update
 * the task deadlines" named only the task register and the envelope refused the
 * publish half; and "Búðu til verkefni fyrir þau atriði" (verkefni = tasks, the
 * document open) authorised only PROJECT creation.
 */
export interface EnvelopeCapabilityHint {
  /** The request is an operation on an authored document. */
  artifact?: boolean;
  /** "Create tasks for the items in the document" — tasks, sourced from the artifact. */
  tasksFromDocument?: boolean;
  /**
   * The router settled a DOCUMENT turn: the envelope authorises the document
   * operations it asked for plus the canonical registers its own instruction
   * explicitly asks to change — and nothing that register words in the content
   * or in pasted material would otherwise have widened to.
   */
  documentScope?: boolean;
  documentOps?: Array<'create' | 'edit' | 'publish'>;
  canonicalAsks?: RegisterId[];
  /**
   * 3.79.6 — the request names SEVERAL distinct work products ("Create both a
   * survey and a checklist."). Only one document can be created at a time, so
   * the app asks which one instead of collapsing them: this forbids EVERY
   * artifact write for the turn (the prohibition is enforced even when the rest
   * of the envelope would be unrestricted), guaranteeing zero writes.
   */
  multiDocument?: boolean;
  /**
   * Stage 3 — the router settled a PROPOSAL turn. Enforced even when the rest of
   * the envelope would be unrestricted, exactly like `multiDocument`: the turn
   * authorises zero canonical writes.
   */
  proposalOnly?: boolean;
}

const BULK_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:öll|allar|alla|allir|hverj|sérhver)\p{L}*/iu,
  /\b(?:all|every|each|bulk|batch|multiple|several)\b/i,
];

/**
 * 3.79.5 (adversarial review) — an explicit negation of PUBLICATION forbids the
 * publish op, in both languages and both negation orders, exactly the publish
 * family `capability.ts`'s `PROHIBITED_WRITE_PATTERNS` has carried since 3.79.2
 * for the ROUTER. The envelope's own prohibition list had no publish verb at
 * all, so outside document scope (where the document-op rule covers it) "Do not
 * publish the Work Product yet." and "Búðu til drög en ekki birtu hana." left
 * `publish_artifact` permitted on an otherwise unrestricted turn — the one
 * instruction a draft request always carries was the one nothing enforced.
 *
 * Per-op, never the artifact group: the same sentence asks for the create, and
 * a group prohibition would refuse it. False positives are harmless by
 * construction (the op was never requested); a missed prohibition publishes a
 * contractual document the user withheld.
 */
const PUBLISH_PROHIBITION_PATTERNS: RegExp[] = [
  // "Do not publish the Work Product yet." / "without publishing the report".
  /\b(?:do\s*n[o']t|don't|never|without)\s+(?!forget|fail|neglect|hesitate|miss)(?:(?:also|even|yet|now|ever|actually|please)\s+)?publish\w*\b/iu,
  // "ekki birta skjalið", "ekki gefa verkvöruna út" — negation leads. `gefa`
  // alone ("ekki gefa mér yfirlit") can only ever over-prohibit a publish the
  // turn did not ask for; the asymmetric cost is the point.
  /(?<!\p{L})(?:ekki|aldrei|án\s+þess\s+að)\s+(?!gleym)(?:(?:heldur|samt|núna|neitt)\s+)?(?:birta|birtu|birtið|gefa|gefðu)\b/iu,
  // "Birtu þetta ekki" / "gefðu það ekki út" — the verb leads, the negation trails.
  /(?<!\p{L})(?:birtu|birta|birtið|gefðu|gefa)\s+(?:\p{L}+\s+){0,2}?ekki(?!\p{L})/iu,
];

/**
 * The document operations the message explicitly puts off-limits.
 *
 * Read from the user's OWN words only (3.79.12): a publish prohibition inside
 * quoted CONTENT ("Add the sentence: \"Do not publish this.\"") is what the user
 * asked to WRITE, not an instruction to the app. The shared `ownWords` reader
 * sets those spans aside; an entirely-quoted message keeps its text.
 */
function prohibitedDocumentOps(message: string): Set<'create' | 'edit' | 'publish'> {
  const out = new Set<'create' | 'edit' | 'publish'>();
  const text = ownWords(String(message ?? ''));
  for (const pattern of PUBLISH_PROHIBITION_PATTERNS) {
    const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
    if (re.test(text)) out.add('publish');
  }
  return out;
}

/** Plural/collective language on the user's own message. */
function isBulkMessage(message: string): boolean {
  return BULK_PATTERNS.some((p) => p.test(message));
}

/**
 * Derive the envelope, then apply the one hint that must survive every widening
 * rule: a multi-document request authorises NO artifact write at all.
 *
 * 3.79.6 — "Create both a survey and a checklist." names two work products and
 * the app asks which one to create. The prohibition is added AFTER the core so
 * it is enforced even when the rest of the message would widen the envelope to
 * unrestricted (the same "a prohibition is never widened away" rule as
 * `forbiddenGroupKeys`), and so `narrowWorkProductProhibition` cannot remove it.
 * `checkWriteAuthority` checks `forbiddenGroupKeys` first, so `create_artifact`,
 * `edit_artifact`, `publish_artifact` and `create_artifact_tasks` are all
 * refused — zero writes.
 */
export function deriveWriteEnvelope(
  message: string,
  intent: TurnIntent,
  hint: EnvelopeCapabilityHint = {}
): WriteAuthorityEnvelope {
  const envelope = deriveWriteEnvelopeCore(message, intent, hint);
  // The no-write verdict survives every widening rule, exactly like a
  // prohibition: a negated request that named no register would otherwise be
  // `unrestricted` and authorise the write it forbade.
  if (intent.noWrite) envelope.noWrite = true;
  // A MAILBOX REVIEW turn authorises zero direct canonical writes even when it
  // ends "…and update the project". The update the user asked for is the
  // proposal set `review_communications` raises, applied through the one
  // approval step — never a `create_rfi` the model invented mid-review.
  if (intent.mailboxReview) envelope.noWrite = true;
  // Stage 3 — a proposal turn authorises ZERO canonical writes, and the
  // prohibition survives every widening rule for the same reason `noWrite`
  // does: the turn names a register but no write verb, so the core would make
  // it `unrestricted` and authorise exactly the create the user did not ask for.
  if (hint.proposalOnly) envelope.proposalOnly = true;
  if (hint.multiDocument) {
    const forbidden = envelope.forbidden ?? new Set<RegisterId>();
    forbidden.add('artifact');
    envelope.forbidden = forbidden;
    envelope.forbiddenGroupKeys = groupKeysFor(forbidden);
  }
  return envelope;
}

/** Review-shaped phrasing already implies no writes at all — handled elsewhere. */
function deriveWriteEnvelopeCore(
  message: string,
  intent: TurnIntent,
  hint: EnvelopeCapabilityHint = {}
): WriteAuthorityEnvelope {
  const text = String(message ?? '');
  if (hint.documentScope) {
    // Found live: on EVERY document turn the envelope was unrestricted — the
    // content named registers (a plan "for changes", a section "about handover",
    // pasted site notes), which read as a compound request. The document turn
    // authorises its document operations and the registers its instruction
    // explicitly asks for, and nothing else.
    const forbiddenHere = prohibitedRegisters(text);
    const forbiddenDocOps = prohibitedDocumentOps(text);
    narrowWorkProductProhibition(forbiddenHere, forbiddenDocOps, hint.documentOps, text);
    const scoped = new Set<RegisterId>(['artifact', ...(hint.canonicalAsks ?? [])]);
    for (const register of forbiddenHere) scoped.delete(register);
    const refs = intent.references ?? [];
    return {
      registers: scoped,
      groupKeys: groupKeysFor(scoped),
      kinds: new Set(),
      references: refs,
      plurality: isBulkMessage(text) || refs.length >= 2 ? 'bulk' : refs.length === 1 ? 'single' : 'unknown',
      unrestricted: false,
      forbidden: forbiddenHere,
      forbiddenGroupKeys: groupKeysFor(forbiddenHere),
      forbiddenDocumentOps: forbiddenDocOps,
      documentOps: new Set(hint.documentOps ?? []),
    };
  }
  const registers = new Set(intent.registers);
  if (hint.artifact) registers.add('artifact');
  if (hint.tasksFromDocument) {
    registers.add('task');
    registers.add('artifact');
    // "verkefni" is both "project" and "tasks"; the router decided it meant
    // tasks drawn from the document, so it must not authorise a PROJECT create.
    registers.delete('project');
  }
  // Delivery 6 — the register a Mission command NAMES as its target is the
  // SUBJECT of the responsibility, not a second request. "Fylgdu RFI-777 eftir"
  // adds `rfi` (the reference) beside `mission`, which reads as a compound ask
  // and widened the envelope to unrestricted. When the mission command is the
  // WHOLE write request, the envelope is the mission family only. A genuine
  // compound ("… og lokaðu henni") yields a second, non-mission candidate and
  // is deliberately left alone.
  if (isMissionCommand(text)) {
    const candidates = findExplicitWriteCandidates(text);
    if (candidates.length > 0 && candidates.every((c) => c.register === 'mission')) {
      registers.clear();
      registers.add('mission');
    }
  }
  // Delivery 5 — the register a WATCH command names as its target (an RFI, a
  // task, a deliverable) is the SUBJECT of the watch, not a second request.
  // "Segðu mér þegar RFI-777 er svarað" adds `rfi` beside `watch`, which reads
  // as a compound ask and widened the envelope to unrestricted — the one shape
  // that could authorise an RFI write on a notification request. When the watch
  // command is the WHOLE write request, the envelope is the watch family only.
  if (isWatchCommand(text)) {
    const candidates = findExplicitWriteCandidates(text);
    if (candidates.length > 0 && candidates.every((c) => c.register === 'watch')) {
      registers.clear();
      registers.add('watch');
    }
  }
  const forbidden = prohibitedRegisters(text);
  const forbiddenDocOps = prohibitedDocumentOps(text);
  narrowWorkProductProhibition(forbidden, forbiddenDocOps, hint.documentOps, text);
  for (const register of forbidden) registers.delete(register);
  const groupKeys = groupKeysFor(registers);

  const kinds = new Set<EnvelopeWriteKind>();
  if (intent.verb === 'write' && intent.writeKind === 'create') kinds.add('create');
  if (intent.verb === 'write' && intent.writeKind === 'update') kinds.add('update');
  if (intent.verb === 'write' && intent.writeKind === 'delete') kinds.add('delete');

  const references = intent.references ?? [];
  const plurality: WriteAuthorityEnvelope['plurality'] =
    isBulkMessage(text) || references.length >= 2
      ? 'bulk'
      : references.length === 1
        ? 'single'
        : 'unknown';

  // Widen, never starve. A message with no verb signal at all ("RFI-ASH er enn í
  // vinnslu" reports a status without an imperative) must not have writes
  // refused on the strength of a classifier that did not fire; the existing
  // per-call guards still apply. Nor may a request that names no register narrow
  // by register, nor a compound request narrow by kind.
  const hasWriteSignal = intent.verb === 'write' || hasWriteVerbLanguage(text);
  // "Tasks from the document" is ONE operation that happens to touch two group
  // keys (the tasks, and the document they come from). Counted as two
  // registers it read as a compound request and widened to unrestricted — which
  // let `create_project` through on exactly the "verkefni" turn it exists for.
  const distinctAsks = new Set(registers);
  if (hint.tasksFromDocument) distinctAsks.delete('artifact');
  const compound = distinctAsks.size >= 2 || (intent.verb === 'write' && intent.writeKind === 'unknown');
  const unrestricted = !hasWriteSignal || registers.size === 0 || compound;

  return {
    registers,
    groupKeys,
    kinds,
    references,
    plurality,
    unrestricted,
    forbidden,
    forbiddenGroupKeys: groupKeysFor(forbidden),
    forbiddenDocumentOps: forbiddenDocOps,
  };
}

/**
 * A reply that only CONFIRMS what the previous turn proposed — "Já, búðu þau
 * til.", "yes, go ahead". It names no register and no row of its own, so on its
 * own it is unclassifiable and would widen to unrestricted. Found live: after
 * "Búðu til verkefni fyrir þau atriði …" (tasks), "Já, búðu þau til." let the
 * model create an RFI nobody asked for. A confirmation carries the scope of what
 * it confirms (`inheritEnvelope`), never more.
 */
const CONFIRMATION_OPENER =
  /^\s*(?:já|jú|yes|yep|yeah|ok(?:ay)?|sure|endilega|gjörðu svo vel|gerðu það|go ahead|do it|please do|staðfest|samþykkt|confirm(?:ed)?)(?!\p{L})/iu;

export function isBareConfirmation(message: string, intent: TurnIntent): boolean {
  const text = String(message ?? '').trim();
  if (!text || text.length > 80) return false;
  if (!CONFIRMATION_OPENER.test(text)) return false;
  return intent.registers.size === 0 && (intent.references ?? []).length === 0;
}

/**
 * The previous turn's scope, for a bare confirmation of it. Only a RESTRICTED
 * envelope is inherited: a "yes" after a question (unrestricted — no write was
 * asked for) behaves exactly as before.
 */
export function inheritEnvelope(previous: WriteAuthorityEnvelope): WriteAuthorityEnvelope {
  return {
    registers: new Set(previous.registers),
    groupKeys: new Set(previous.groupKeys),
    kinds: new Set(previous.kinds),
    references: [...previous.references],
    plurality: previous.plurality,
    unrestricted: previous.unrestricted,
    // A bare confirmation is itself a positive request ("yes, create them"), so
    // it inherits the previous SCOPE but never its no-write fence — otherwise a
    // "yes" after "Don't create it yet." would inherit the prohibition.
    noWrite: false,
    forbidden: previous.forbidden ? new Set(previous.forbidden) : undefined,
    forbiddenGroupKeys: previous.forbiddenGroupKeys ? new Set(previous.forbiddenGroupKeys) : undefined,
    forbiddenDocumentOps: previous.forbiddenDocumentOps ? new Set(previous.forbiddenDocumentOps) : undefined,
    documentOps: previous.documentOps ? new Set(previous.documentOps) : undefined,
  };
}

/**
 * The envelope's OWN write-signal patterns. A local policy decision, not the
 * classifier's: `hasExplicitWriteRequest` in `intent.ts` is the review-turn
 * permission and importing it here would invite the two questions to be
 * conflated. This one only asks "is there any language to narrow FROM".
 *
 * The Icelandic stem atoms come from the ONE shared vocabulary in
 * `writeLanguage.ts` — the envelope's historical set, which carries
 * `búðu`/`búa`/`minntu`/`sendu` in addition to the classifier's. Discovery is
 * `findWriteOccurrences`, and its context evidence is deliberately IGNORED
 * here: this signal has always been RAW-text, state-blind and negation-blind.
 */
const ENVELOPE_WRITE_PATTERNS: readonly RegExp[] = [
  /\b(?:create|add|make|new|update|change|set|edit|close|delete|remove|assign|move|mark|log|record|schedule|reschedule|bump|tick|approve|reject)\b/i,
  new RegExp(`(?<!\\p{L})(?:${ICELANDIC_ENVELOPE_WRITE_STEMS})\\p{L}*`, 'iu'),
];

function hasWriteVerbLanguage(message: string): boolean {
  return findWriteOccurrences(message, ENVELOPE_WRITE_PATTERNS).length > 0;
}

/** Which of the three primary kinds this tool performs, when it names one. */
export function envelopeKindOf(tool: string): EnvelopeWriteKind | null {
  const n = String(tool ?? '').toLowerCase();
  if (n.startsWith('create_') || n.startsWith('add_') || n.startsWith('log_') || n.startsWith('save_')) {
    return 'create';
  }
  if (n.startsWith('update_') || n.startsWith('edit_') || n.startsWith('resolve_')) return 'update';
  if (n.startsWith('delete_') || n.startsWith('unlink_')) return 'delete';
  return null;
}

export interface WriteAuthorityCheck {
  allowed: boolean;
  /** Which half of the envelope refused it. */
  rule?: 'register' | 'write-kind' | 'prohibited' | 'document-op';
  /** One honest sentence naming what WAS authorised. */
  reason?: string;
  /** True when the name-allowance admitted a write the register rule would refuse. */
  admittedByName?: boolean;
}

/**
 * Does the call's own target appear in the user's message?
 *
 * This is the half a message-derived envelope cannot know: `update_task` on a
 * row the user QUOTED ("Mark \"E2E-UPDATE — Yfirfara teikningar\" as done") is
 * authorised by the naming itself, even when the title contains a word that
 * classifies as another register — "teikningar" pulls in the notebook register,
 * and refusing a task update on that basis would be the envelope inventing a
 * constraint the user did not state. A row the user named cannot be an
 * expansion.
 *
 * Applies ONLY to writes on EXISTING rows. A CREATE is never "the row the user
 * named": naming a row that exists implies a change to it, and the live
 * incident this guard exists for is a close-shaped request reaching for
 * `create_rfi` with the very title the user recited.
 */
function targetNamedByUser(args: Record<string, any> | undefined, rawUserMessage: string | undefined): boolean {
  if (!rawUserMessage) return false;
  const haystack = normaliseForName(rawUserMessage);
  for (const key of ['targetName', 'title', 'name', 'subject', 'rfiNo', 'coNumber', 'refNo', 'packageNo']) {
    const raw = (args ?? {})[key];
    if (typeof raw !== 'string') continue;
    const needle = normaliseForName(raw);
    // Short strings ("X", "3") match half the language; require something that
    // can only be a name.
    if (needle.length >= 8 && haystack.includes(needle)) return true;
  }
  return false;
}

function normaliseForName(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s\u00a0]+/g, ' ')
    .replace(/[\u2010-\u2015-]/g, '-')
    .trim();
}

/**
 * The artifact capability's group keys.
 *
 * Exempt from the create/update KIND rule, and only from that rule: a document
 * edit is expressed through ONE tool (`edit_artifact` covers insert, replace,
 * move and delete), so "bættu atriði við gátlistann" — which the language
 * classifier reads as a CREATE — must not have its edit refused as "the request
 * asked to create, and this call would update". The REGISTER rule still applies
 * (an artifact tool on an RFI-only request is refused), and the edit engine
 * itself refuses a malformed patch.
 */
const ARTIFACT_GROUP_KEYS: ReadonlySet<string> = new Set([
  'artifact',
  'edit_artifact',
  'publish_artifact',
  'read_artifact',
  'extract_artifact_action',
  'artifact_task',
]);

/**
 * Is this write inside the request's authority?
 *
 * Reads are never judged here. A write is refused only when the request ITSELF
 * settled the question and this call contradicts it — a different register, or
 * the opposite kind.
 */
export function checkWriteAuthority(
  tool: string,
  envelope: WriteAuthorityEnvelope | undefined,
  args?: Record<string, any>,
  rawUserMessage?: string
): WriteAuthorityCheck {
  if (!envelope) return { allowed: true };
  if (!tool || !isWriteOperationName(tool)) return { allowed: true };

  // The request asked for no change at all. Refused before every other rule,
  // including `unrestricted` — a negated request that named no register was
  // exactly the case that widened and authorised the forbidden write.
  if (envelope.noWrite) {
    return {
      allowed: false,
      rule: 'prohibited',
      reason: 'the request explicitly asked for no change',
    };
  }

  // Stage 3 — a proposal turn authorises zero canonical writes. Refused before
  // `unrestricted`, for the same reason as `noWrite`: "Leggðu til þrjú RFI"
  // names a register but no write verb, so the core envelope is unrestricted and
  // would otherwise authorise the `create_rfi` the live model chose. The
  // proposal set is recorded by `propose_canonical_records`, which is a read.
  if (envelope.proposalOnly) {
    return {
      allowed: false,
      rule: 'prohibited',
      reason: 'the request asked for proposals to consider, not for records to be created',
    };
  }

  // `create_document` files a generated file into the notebook library. It is
  // the document-producing WRITE half of the same request `create_artifact`
  // serves, so it belongs to the artifact group for the envelope exactly as it
  // does for the mutation grant (`mutationFamilyOf`). Without this a turn whose
  // whole point was a report authorised `create_artifact` and refused
  // `create_document` with "that register (artifact) was not named".
  const groupKey = tool === 'create_document' ? 'artifact' : toolGroupKey(tool);
  const kind = envelopeKindOf(tool);

  // An explicit prohibition holds even when the rest of the request widened.
  if (envelope.forbiddenGroupKeys?.has(groupKey)) {
    return {
      allowed: false,
      rule: 'prohibited',
      reason: `the request said not to change ${[...(envelope.forbidden ?? [])].join('/')}`,
    };
  }
  // A per-op document prohibition (3.79.5): "Create a draft but do not publish
  // it." keeps the create and refuses the publish — checked before
  // `unrestricted`, exactly like the register prohibition above.
  if (envelope.forbiddenDocumentOps?.size) {
    const op =
      tool === 'create_artifact' ? 'create' : tool === 'edit_artifact' ? 'edit' : tool === 'publish_artifact' ? 'publish' : null;
    if (op && envelope.forbiddenDocumentOps.has(op)) {
      const said = op === 'publish' ? 'publish' : op;
      return {
        allowed: false,
        rule: 'prohibited',
        reason: `the request said not to ${said} the document`,
      };
    }
  }
  if (envelope.unrestricted) return { allowed: true };

  // A document turn: the document operations it asked for, and only those.
  if (envelope.documentOps) {
    const op =
      tool === 'create_artifact' || tool === 'create_document'
        ? 'create'
        : tool === 'edit_artifact'
          ? 'edit'
          : tool === 'publish_artifact'
            ? 'publish'
            : null;
    if (op && !envelope.documentOps.has(op)) {
      const asked = [...envelope.documentOps];
      return {
        allowed: false,
        rule: 'document-op',
        reason: `the request asked to ${asked.length ? asked.join(' and ') : 'work on'} the document, not to ${op} one`,
      };
    }
    // Tasks drawn from a document are TASK writes: they need the task register.
    if (tool === 'create_artifact_tasks' && !envelope.registers.has('task')) {
      return { allowed: false, rule: 'register', reason: 'the request did not ask to create tasks' };
    }
  }

  // `annotate_pdf` produces a NEW annotated document from an existing source.
  // It belongs to the DOCUMENT family (like `create_document`), so a document
  // turn's `artifact` scope authorises it; on a plain notebook turn the
  // notebook register's own `annotate_pdf` group key authorises it. Both are
  // the user's request for this file, and the handler proves the source and
  // placement. The write-kind rule is skipped because "merktu" classifies as
  // UPDATE while the tool necessarily CREATES the new copy.
  if (tool === 'annotate_pdf') {
    if (envelope.groupKeys.has('artifact') || envelope.groupKeys.has('annotate_pdf')) {
      return { allowed: true };
    }
    return {
      allowed: false,
      rule: 'register',
      reason: `the request did not ask to change a document (it named ${describeRegisters(envelope)})`,
    };
  }

  // A group key no register claims (alerts, output, the daily plan) is not a
  // register row, and refusing it would block capability the envelope never
  // had an opinion about. The atlasRuntime coverage guard is what keeps the
  // claimed set complete.
  const isRegisterTool = CLAIMED_GROUP_KEYS.has(groupKey);
  if (isRegisterTool && !envelope.groupKeys.has(groupKey)) {
    if (kind !== 'create' && !envelope.documentOps && targetNamedByUser(args, rawUserMessage)) {
      // The user named this row; its register is therefore within the request's
      // authority whatever other words in the message classified as.
      return { allowed: true, admittedByName: true };
    }
    return {
      allowed: false,
      rule: 'register',
      reason: `the request did not ask to change that register (it named ${describeRegisters(envelope)})`,
    };
  }

  if (
    isRegisterTool &&
    kind &&
    envelope.kinds.size === 1 &&
    !envelope.kinds.has(kind) &&
    !ARTIFACT_GROUP_KEYS.has(groupKey)
  ) {
    const asked = [...envelope.kinds][0];
    return {
      allowed: false,
      rule: 'write-kind',
      reason: `the request asked to ${asked}, and this call would ${kind} a row`,
    };
  }

  return { allowed: true };
}

function describeRegisters(envelope: WriteAuthorityEnvelope): string {
  const names = [...envelope.registers];
  return names.length ? names.join('/') : 'no particular register';
}

function splitReference(ref: string): { prefix: string; number: number } | null {
  const m = /^(.+)-(\d+)$/u.exec(String(ref ?? '').trim());
  return m ? { prefix: m[1].toUpperCase(), number: Number(m[2]) } : null;
}

/** Does this row label carry exactly the named reference (RFI-031 ≠ RFI-310)? */
export function labelCarriesReference(named: string, label: string): boolean {
  const wanted = splitReference(named);
  if (!wanted) return false;
  return extractReferences(label).some((r) => {
    const got = splitReference(r);
    return !!got && got.prefix === wanted.prefix && got.number === wanted.number;
  });
}

/**
 * Is the row a write resolved to the row the user NAMED?
 *
 *   `match`             — the row carries exactly that reference;
 *   `mismatch`          — the register uses that reference scheme and this row
 *                         carries a different reference (or none);
 *   `not-this-register` — no row of this register uses the named reference's
 *                         prefix at all, so the reference is about something
 *                         else ("Lokaðu RFI-031 og uppfærðu áhættuna X" updating
 *                         the risk, or "samkvæmt ISO 9001").
 *
 * 3.69.0 compared with `squash(label).includes(squash(named))`, so "RFI-031"
 * accepted RFI-310 … RFI-319, and it applied the check to EVERY register's
 * update — refusing the risk half of a compound request because a risk title
 * does not contain "RFI-031".
 */
export function namedReferenceVerdict(
  named: string,
  resolvedLabel: string,
  registerLabels: string[]
): 'match' | 'mismatch' | 'not-this-register' {
  const wanted = splitReference(named);
  if (!wanted) return 'not-this-register';
  const schemes = new Set(
    registerLabels.flatMap((label) => extractReferences(label).map((r) => splitReference(r)?.prefix ?? ''))
  );
  if (!schemes.has(wanted.prefix)) return 'not-this-register';
  return labelCarriesReference(named, resolvedLabel) ? 'match' : 'mismatch';
}

// ── Explicit prohibitions ────────────────────────────────────────────────────

/**
 * Registers the user EXPLICITLY put off-limits in this request.
 *
 * "Update the execution plan, but don't change any project tasks." names the
 * task register — which, before this, WIDENED the envelope (two registers =
 * compound = unrestricted) and so authorised exactly the writes the user had
 * just forbidden. A prohibition is the strongest authority signal a message can
 * carry; it is enforced below the model even when the rest of the envelope is
 * unrestricted.
 *
 * Deliberately narrow: an explicit negation + a change verb (or "any/no") + the
 * register noun, in the same clause. "Ekki gleyma að loka RFI-031" (don't forget
 * to close it) is not a prohibition — `gleyma` is not a change verb.
 */
const PROHIBITION_PATTERNS: RegExp[] = [
  // "don't change any project tasks", "without creating risks". NOT "don't
  // forget to update the tasks" — that is a request. The articles are part of
  // the qualifier list: without `a|an`, "Do not create a Work Product." captured
  // the noun "a Work" and the prohibition named nothing at all (3.79.4).
  /\b(?:do\s*n[o']t|don't|never|without)\s+(?!forget|fail|neglect|hesitate|miss)(?:(?:also|even|yet|now|ever|actually|please)\s+)?(?:change|touch|create|add|update|modify|edit|delete|remove|make|write|log)\w*\s+(?:any\s+|the\s+|new\s+|more\s+|a\s+|an\s+|this\s+|that\s+|these\s+|those\s+)*(?:project\s+)?(?<noun>[\p{L}-]+(?:\s+[\p{L}-]+)?)/iu,
  /\bno\s+(?:new\s+)?(?<noun>tasks?|risks?|rfis?|deliverables?|events?|notes?)\b/iu,
  // "ekki breyta neinum verkþáttum", "án þess að stofna áhættur". NOT "ekki
  // gleyma að uppfæra verkþættina" — that is a request.
  /(?<!\p{L})(?:ekki|án\s+þess\s+að)\s+(?!gleym)(?:(?:heldur|samt|núna|neitt)\s+)?(?:breyta|breytið|breyttu|búa\s+til|stofna|skrá|bæta\s+við|uppfæra|snerta|eyða|fikta\s+í)\s+(?:neinu?m?\s+|nein\p{L}*\s+|í\s+|nýj\p{L}*\s+|þetta\s+|þessi\s+|þessum\s+|þessa\s+|þennan\s+|þau\s+|þær\s+|þá\s+)*(?<noun>\p{L}+)/iu,
  // "búðu ekki til nýjar áhættur"
  /(?<!\p{L})(?:búðu|stofnaðu|skráðu|breyttu|uppfærðu)\s+ekki\s+(?:til\s+)?(?:nein\p{L}*\s+|nýj\p{L}*\s+)*(?<noun>\p{L}+)/iu,
  /(?<!\p{L})(?:engar?|engin|engum|enga)\s+(?:nýj\p{L}*\s+)?(?<noun>verkþ\p{L}+|áhætt\p{L}+|fyrirspurn\p{L}*|verkefn\p{L}*)/iu,
];

/**
 * The work product itself is not a register noun `classifyTurn` knows, so
 * "Do not create a Work Product." contributed NO forbidden group — and the
 * prohibition was unenforceable the moment a model dispatched an artifact
 * anyway. 3.79.4 made the `artifact` fence executable (a provider writes a whole
 * document under it), so the prohibition has to be enforceable in the same
 * breath: an explicit negation of the work product forbids the artifact group.
 */
const WORK_PRODUCT_NOUN =
  /(?<!\p{L})(?:work\s*products?|artifacts?|vinnuskjal\p{L}*|verkv[öo]r\p{L}*|skjal\p{L}*)(?!\p{L})/iu;

export function prohibitedRegisters(message: string): Set<RegisterId> {
  const out = new Set<RegisterId>();
  // 3.79.12 — the user's OWN words, never quoted CONTENT. A prohibition the user
  // is asking to WRITE ("Add the sentence: \"Do not create a Work Product.\"")
  // must not forbid the artifact operation the request actually asks for.
  const text = ownWords(String(message ?? ''));
  for (const pattern of PROHIBITION_PATTERNS) {
    const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
    for (const m of text.matchAll(re)) {
      const noun = m.groups?.noun ?? '';
      if (!noun) continue;
      if (WORK_PRODUCT_NOUN.test(noun)) out.add('artifact');
      for (const register of classifyTurn(noun).registers) out.add(register);
    }
  }
  // A persistence prohibition that names a DIFFERENT canonical register
  // ("Update the Risk but don't save the Task.") is a cross-object register
  // prohibition. A same-object one ("…don't save it.") is handled by
  // `intent.noWrite`, never here.
  for (const register of scanPersistenceProhibitions(text).registers) out.add(register);
  return out;
}

/**
 * 3.79.6 — WHICH work-product operation a prohibition negates.
 *
 * "Do not create a Work Product." forbids the artifact GROUP (create AND
 * publish — the pinned 3.79.4/3.79.5 behaviour). But "Uppfærðu verkvöruna V01 en
 * búðu ekki til nýja verkvöru" asks for an EDIT and forbids a CREATE, and a
 * group prohibition refused the edit the user asked for while only the create
 * needed refusing. This detects the specific op so the envelope can narrow to
 * it — but only when the turn POSITIVELY asks for a different document op (see
 * `narrowWorkProductProhibition`); a bare prohibition keeps the group.
 */
const WORK_PRODUCT_CREATE_NEGATION: RegExp[] = [
  /\b(?:do\s*n[o']t|don't|never|without|no)\s+(?:(?:also|even|yet|now|ever|actually|please|a|an|any|new|another|more)\s+)*(?<!\p{L})(?:create|make|add|write|build|prepare|draft|generate|produce)\b/iu,
  /(?<!\p{L})(?:ekki|aldrei|án\s+þess\s+að)\s+(?:(?:heldur|samt|núna|neitt|nýj\p{L}*|nýjan|neina|neinn|meiri)\s+)*(?<!\p{L})(?:búa\s+til|búðu\s+til|stofna|skrá|gera|gerðu|útbúa|semja|skrifa)/iu,
  /(?<!\p{L})(?:búðu|stofnaðu|skráðu|gerðu)\s+ekki(?!\p{L})/iu,
];
const WORK_PRODUCT_EDIT_NEGATION: RegExp[] = [
  /\b(?:do\s*n[o']t|don't|never|without)\s+(?:(?:also|even|yet|now|ever|actually|please|a|an|any|this|the)\s+)*(?<!\p{L})(?:edit|update|change|modify|rewrite|revise|amend|insert|delete|remove|reorder|mark|close)\b/iu,
  /(?<!\p{L})(?:ekki|aldrei|án\s+þess\s+að)\s+(?:(?:heldur|samt|núna|neitt)\s+)*(?<!\p{L})(?:breyta|breyttu|uppfæra|uppfærðu|endurskrifa|laga|leiðrétta|endurraða|eyða|eyddu|fjarlæg|merktu|setja\s+inn)/iu,
  /(?<!\p{L})(?:breyttu|uppfærðu|eyddu|fjarlægðu|merktu|skráðu)\s+(?:\p{L}+\s+){0,2}?ekki(?!\p{L})/iu,
];

export function prohibitedWorkProductOps(message: string): Set<'create' | 'edit' | 'publish'> {
  const out = new Set<'create' | 'edit' | 'publish'>();
  // 3.79.12 — the user's own words: a negation inside quoted content is not a
  // prohibition, and a real outside negation still is.
  const text = ownWords(String(message ?? ''));
  // Only meaningful when the message actually names a work product; a noun-less
  // negation is about a register row and is handled by `prohibitedRegisters`.
  if (!WORK_PRODUCT_NOUN.test(text)) return out;
  if (WORK_PRODUCT_CREATE_NEGATION.some((re) => re.test(text))) out.add('create');
  if (WORK_PRODUCT_EDIT_NEGATION.some((re) => re.test(text))) out.add('edit');
  if (PUBLISH_PROHIBITION_PATTERNS.some((re) => re.test(text))) out.add('publish');
  return out;
}

/**
 * Narrow a work-product GROUP prohibition to the op it actually negates — but
 * only when the turn positively asks for a DIFFERENT document op. The narrowing
 * is the difference between "edit it, do not create a new one" (edit kept,
 * create refused) and a bare "Do not create a Work Product." (the whole group
 * stays refused, exactly as pinned since 3.79.4).
 */
function narrowWorkProductProhibition(
  forbidden: Set<RegisterId>,
  forbiddenDocOps: Set<'create' | 'edit' | 'publish'>,
  documentOps: ReadonlyArray<'create' | 'edit' | 'publish'> | undefined,
  text: string
): void {
  if (!forbidden.has('artifact')) return;
  const negated = prohibitedWorkProductOps(text);
  if (negated.size === 0) return;
  const asks = documentOps ?? [];
  // Narrow only when the request asks for an op the prohibition does NOT cover.
  if (!asks.some((op) => !negated.has(op))) return;
  forbidden.delete('artifact');
  for (const op of negated) forbiddenDocOps.add(op);
}

/**
 * The refusal the executor returns. Ends with the `wasApplied()` contract
 * sentence, like every other refusal in the resolution layer, so the action log,
 * the Telegram bridge and the claim check all read it as not-applied.
 */
export function writeAuthorityRefusal(tool: string, reason: string): string {
  return (
    `I did not run "${tool}" — ${reason}. I only make changes the request actually authorises; ` +
    'ask for that extra change explicitly and I will do it as its own step. ' +
    'Nothing was changed.'
  );
}
