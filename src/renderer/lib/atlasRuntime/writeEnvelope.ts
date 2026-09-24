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
import { CLAIMED_GROUP_KEYS, groupKeysFor, type RegisterId, type TurnIntent } from './intent';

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
}

const BULK_PATTERNS: RegExp[] = [
  /(?<!\p{L})(?:öll|allar|alla|allir|hverj|sérhver)\p{L}*/iu,
  /\b(?:all|every|each|bulk|batch|multiple|several)\b/i,
];

/** Plural/collective language on the user's own message. */
function isBulkMessage(message: string): boolean {
  return BULK_PATTERNS.some((p) => p.test(message));
}

/** Review-shaped phrasing already implies no writes at all — handled elsewhere. */
export function deriveWriteEnvelope(message: string, intent: TurnIntent): WriteAuthorityEnvelope {
  const text = String(message ?? '');
  const registers = new Set(intent.registers);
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
  const compound = registers.size >= 2 || (intent.verb === 'write' && intent.writeKind === 'unknown');
  const unrestricted = !hasWriteSignal || registers.size === 0 || compound;

  return { registers, groupKeys, kinds, references, plurality, unrestricted };
}

/**
 * Local copy of the verb test from `intent.ts` — deliberately NOT imported,
 * because `hasExplicitWriteRequest` there is the review-turn permission and
 * imports of it here would invite the two questions to be conflated. This one
 * only asks "is there any language to narrow FROM".
 */
function hasWriteVerbLanguage(message: string): boolean {
  return (
    /\b(?:create|add|make|new|update|change|set|edit|close|delete|remove|assign|move|mark|log|record|schedule|reschedule|bump|tick|approve|reject)\b/i.test(
      message
    ) ||
    /(?<!\p{L})(?:búðu|búa|stofn|skrá|bætt|bæta|breytt|breyta|uppfær|loka|eyð|sett|setja|fær|merk|úthlut|tengd|tengja|hækk|lækk|hak|bóka|minntu|sendu)\p{L}*/iu.test(
      message
    )
  );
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
  rule?: 'register' | 'write-kind';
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
  if (!envelope || envelope.unrestricted) return { allowed: true };
  if (!tool || !isWriteOperationName(tool)) return { allowed: true };

  const groupKey = toolGroupKey(tool);
  const kind = envelopeKindOf(tool);

  // A group key no register claims (alerts, output, the daily plan) is not a
  // register row, and refusing it would block capability the envelope never
  // had an opinion about. The atlasRuntime coverage guard is what keeps the
  // claimed set complete.
  const isRegisterTool = CLAIMED_GROUP_KEYS.has(groupKey);
  if (isRegisterTool && !envelope.groupKeys.has(groupKey)) {
    if (kind !== 'create' && targetNamedByUser(args, rawUserMessage)) {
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
