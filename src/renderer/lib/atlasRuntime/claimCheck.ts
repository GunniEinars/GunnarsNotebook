/**
 * Atlas must never SAY it changed something it did not change.
 *
 * Reported live, on a real ÍST 35 register. The user asked:
 *
 *     "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR"
 *
 * and Atlas answered:
 *
 *     "Done — updated RFI #1024 (subject: "Samræma samningaútreikninga",
 *      status changed to **closed**, response recorded as "Samningurinn er
 *      endurskoðuð…")"
 *
 * Every particular of that was invented. There is no RFI #1024. No row carries
 * that subject. No such response was ever written. And the real row — "Ítrekun:
 * Breytingar á samningi - JAR og BUR" — was still `under_review` afterwards.
 *
 * **No tool was called at all.** `wasApplied()` needs a tool RESULT to inspect;
 * `buildNaturalConfirmation` only shapes words around a tool result. Neither can
 * see a turn where the model simply talked instead of acting.
 *
 * ── The ownership boundary (3.76.0) ────────────────────────────────────────
 *
 * The check examines **model-authored text only**. The composed response mixes
 * four authors, and only one of them makes claims:
 *
 *   • MODEL-AUTHORED prose        → the ONLY text scanned for claims;
 *   • TRUSTED APP-AUTHORED text   → receipts/refusals; evidence and status, not
 *     claims. Contains change verbs by nature ("Added 1 block(s)", "sent by X
 *     on DATE") — scanning it made the app's own receipt a false correction on
 *     a genuinely successful edit (Phase 4's recorded defect);
 *   • UNTRUSTED SOURCE DATA       → attachment/mail text; never a claim (Phase
 *     3C owns its boundary — not duplicated here);
 *   • USER TEXT                   → instruction; never a positive claim.
 *
 * That is why the input field is named `modelText` and an app-text field
 * (`trustedText`) travels beside it: ownership is STRUCTURAL. No marker parsing
 * ("[tool]"), no length slicing, no word blacklist — a blacklist would make the
 * same mistake one layer down.
 *
 * ── The rule (3.69.0) ───────────────────────────────────────────────────────
 *
 * The unit of judgement is the RESPONSE, not the user's turn. The old gate
 * exempted `intent.verb === 'read'/'analyze'` — "narrating history is expected"
 * — which meant every classifier miss silently disabled the ONE guard built to
 * catch a fabricated confirmation. The question is instead:
 *
 *   > Does the ANSWER assert a material change? If so, is there app evidence?
 *
 * `claims.ts` owns "does the sentence assert a change" — a taxonomy keyed by
 * action and evidence family, with state descriptions ("RFI-031 er lokuð")
 * deliberately excluded because they report the register rather than claiming
 * the answer changed it. This module owns "is there evidence":
 *
 *   • appliedTools / appliedWrites — writes that ran AND passed `wasApplied()`,
 *     with the references from their own arguments, for THIS turn;
 *   • conversationWrites — verified writes persisted on earlier assistant
 *     messages of the same conversation;
 *   • ledgerWrites — verified actions the caller read from the app's own
 *     Activity ledger, for narration of autonomous work.
 *
 * A claim is cleared only by evidence of an ACCEPTED family (`claims.ts`), and
 * when the claim names a reference ("RFI-031") a record that carries references
 * must include it. A read tool having run does not excuse a missing write.
 *
 * Three verdicts, worst first:
 *
 *   `fabricated`    the answer ASSERTS a completed change no evidence supports.
 *   `announcedOnly` the answer announces an IMMINENT one — "I will now close
 *                   the RFI …" — and the turn then ended.
 *   `unattempted`   a write request whose answer claims nothing at all: a
 *                   listing, or prose, and never the verb that was asked for.
 *
 * `fabricated`/`announcedOnly` are evaluated on EVERY turn now, gated only on
 * specific claim language actually appearing in the response. `unattempted` has
 * no such response-text gate — it fires on "no write tool ran" alone — so it
 * stays restricted to a confidently classified `write` turn; evaluating it on
 * every `converse` turn would flag ordinary conversation as a refused mutation.
 *
 * ── The asymmetry ───────────────────────────────────────────────────────────
 *
 * A false positive adds a caution to a turn that changed nothing anyway —
 * annoying. A false negative leaves a fabricated confirmation standing on a
 * contract record — unacceptable. So where the two trade off, this leans toward
 * firing, the same direction `taskStatus`/`riskStatus` lean when a status is
 * unknown.
 *
 * Pure: no IPC, no store, no model.
 */

import { classifyTurn, extractReferences, isPastActionQuestion, REGISTERS, type TurnIntent } from './intent';
import { isWriteOperationName } from '../writePredicate';
import { toolGroupKey } from '../toolCatalog';
import { targetKindOf, type ExecutionOutcome } from './executionOutcome';
import type { ClaimOperationEffects } from './claimEvidence';
import {
  detectStateAbsence,
  type StateAbsenceFinding,
  type StateEvidence,
  type StateQuestion,
} from './stateQuestion';
import {
  detectAffirmedQuestionClaims,
  detectChangeClaims,
  detectImminentIntent,
  hasOfferOrQuestion,
  type ClaimAction,
  type ClaimFamily,
  type DetectedClaim,
} from './claims';

/**
 * Does this tool change something the user owns?
 *
 * Delegates to the ONE write predicate. This module used to carry its own regex,
 * and the two had drifted in both directions: this copy knew `schedule_` and the
 * sandbox's did not, while the sandbox's knew `resolve_`, `send_`, `rename_`,
 * `unlink_` and the folder writes and this one did not — so an applied
 * `resolve_open_loop` could not clear a completion claim it had made true.
 */
export function isWriteTool(name: string): boolean {
  return isWriteOperationName(name);
}

/**
 * Which evidence family does an applied tool belong to?
 *
 * Derived from the name, like every other classification in this codebase — a
 * new `publish_artifact` is a publish the day it is added, and a new
 * `create_*` is a create. Unknown prefixes fall back to `update`, the widest
 * family, so an unrecognised write can still clear a claim it made true (the
 * honest asymmetry: a claim cleared by a real write is never the failure mode
 * worth guarding).
 */
export function writeFamilyOf(toolName: string): ClaimFamily {
  const n = String(toolName ?? '').toLowerCase();
  if (n.startsWith('publish_')) return 'publish';
  // 2026-11-10 — `annotate_pdf` writes the annotated pages AND a NEW document.
  // Its mutation operation is `create`; claims describe both shapes ("created
  // the annotated file" and "marked the drawing"), so it is accepted for both
  // by `claimHasEvidence` below. Without this it fell to `update`, and a
  // truthful "created the annotated PDF" was replaced by a false correction on
  // the accepted native run.
  if (n.startsWith('annotate_')) return 'create';
  if (n.startsWith('generate_') || n.startsWith('render_')) return 'generate';
  if (n.startsWith('send_')) return 'send';
  if (n.startsWith('link_') || n.startsWith('unlink_')) return 'link';
  if (n.startsWith('schedule_')) return 'schedule';
  if (n.startsWith('sync_')) return 'sync';
  if (
    n.startsWith('create_') ||
    n.startsWith('add_') ||
    n.startsWith('log_') ||
    n.startsWith('save_') ||
    n === 'analyze_and_create_tasks' ||
    n === 'autonomous_add_goal' ||
    n.startsWith('scaffold_') ||
    n.startsWith('refine_') ||
    n.startsWith('import_')
  ) {
    return 'create';
  }
  if (n.startsWith('delete_') || n.startsWith('folder_delete')) return 'delete';
  return 'update';
}

/**
 * One write that the APP verified — never a model claim.
 *
 * `refs` are the reference-like values from the call's own arguments and from
 * the result's read-back text (an RFI number, a title, a name). They exist so a
 * claim naming "RFI-031" cannot be vouched for by a verified write to a
 * different row.
 */
export interface AppliedWriteRecord {
  tool: string;
  refs?: string[];
  at?: number;
  /** Where the record came from: diagnostics and tests only. */
  source?: 'turn' | 'conversation' | 'ledger';
  /**
   * Stage 4 — the application-owned execution outcome for this action: the
   * canonical target (id / project / kind), the operation and the actual effect
   * count. Carried so a target-scoped claim can be matched to the ROW it is
   * about instead of to a same-family write somewhere else.
   */
  outcome?: ExecutionOutcome;
  /**
   * Stage 4 — the operation effect the write carried (today, the `status` it
   * set). Present for every write in the bridge / in-app paths; absent on legacy
   * records. Used so a "closed" claim is not cleared by a title-only update.
   */
  effects?: ClaimOperationEffects;
  /**
   * Stage 4 — did this action apply? Only meaningful on `executedEvidence`
   * (which carries refused/failed actions too); omitted on `appliedWrites` /
   * `appliedTools`, where every record is applied by construction.
   */
  applied?: boolean;
}

/**
 * Stage 4 (cross-project remediation) — the application-owned scope of THIS turn.
 *
 * A claim is verified only against evidence about the same canonical row **in
 * the same project**. `AppliedWriteRecord.outcome.target` supplies the EVIDENCE
 * side of that comparison; this supplies the CLAIM side, and it must be built
 * from application-owned context — the active project, the Stage-2 grounded
 * object, the Stage-2 resolved entities — and NEVER from model prose, a visible
 * reference number, `intent.references`, a title, or a tool argument alone.
 *
 * A visible reference is not a project: two live projects routinely both hold an
 * `RFI-01`, so `refsAgree` alone can never establish correspondence.
 *
 * Absent — or present but missing the identity needed to compare — means the
 * verifier has no trusted way to tie a reference-bearing claim to a row, and a
 * TARGET-SCOPED claim is therefore NOT verified. That is the required
 * conservative fallback: a false negative is safe, a cross-project false
 * certainty is not.
 */
export interface ClaimScope {
  /** The project the app believes the turn is about. */
  projectId?: string;
  /** The canonical row the app resolved for the turn, when exactly one did. */
  targetId?: string;
  /** The kind of that row (a `TurnEntityKind`, e.g. `rfi`, `risk`). */
  targetKind?: string;
  /** The references the app resolved, for the transport/diagnostic only —
   *  never authoritative; correspondence is decided by project/target id. */
  refs?: string[];
}

/**
 * One attachment read the turn executed, with its extraction status.
 *
 * STRUCTURED evidence, straight from the `read_attachment` result metadata
 * (`metadata.attachmentRead.status`) — never derived from prose. Only
 * `complete` and `partial` are reads at all; every other status
 * (`failed`, `refused`, `unsupported`, `protected`, `text_unavailable`,
 * `not_found`, `ambiguous`) means no document was read.
 */
export interface AttachmentReadRecord {
  /** e.g. `read_attachment`. */
  tool?: string;
  /** The extraction status the reader reported. */
  status?: string;
}

export interface ClaimCheckInput {
  intent: TurnIntent;
  /**
   * MODEL-AUTHORED text — and nothing else.
   *
   * This is the model's own prose: a streamed preamble and any follow-up
   * summary. It must NEVER be the composed response: application-authored
   * tool-result receipts, refusals and status lines are evidence, not claims,
   * and they travel in `trustedText` instead. (The field was called
   * `responseText` before 3.76.0, and the composed response was passed through
   * it — which made "Added 1 block(s)", written by the application, read as a
   * model claim on a successful edit.)
   */
  modelText: string;
  /**
   * TRUSTED APP-AUTHORED text that the caller composed into the visible
   * response — confirmations, receipts, refusals, status lines.
   *
   * NOT scanned for claims, in any language, whatever verbs it contains. It is
   * consulted for one thing only: the `wasApplied()` contract sentence, so a
   * refusal that already told the user "Nothing was changed." is not told
   * twice.
   */
  trustedText?: string;
  /** Names of tools that ran AND whose result passed `wasApplied()`. */
  appliedTools: string[];
  /**
   * Every tool the turn actually ran, applied or refused.
   *
   * This is what separates "tried and was refused" from "never tried". A write
   * that ran and refused has already told the user why, in a message ending
   * "Nothing was changed." — adding a second notice on top of it would be
   * noise. A turn that only ever read has said nothing at all.
   */
  executedTools?: string[];
  /**
   * Did the turn record a REVIEWED PROPOSAL SET?
   *
   * A write-shaped request can legitimately end in a reviewable plan when the
   * application routes it through `propose_canonical_records` (reconciliation,
   * "suggest three RFIs", a generated task plan). That is not an unattempted
   * write: the user's next turn approves it. Without this signal the
   * `unattempted` verdict replaced a correct plan with "you asked for a change
   * but I only fetched information" — observed live 2026-11-09.
   *
   * It suppresses ONLY `unattempted`. A completed-change claim with no applied
   * write is still `fabricated`, and an imminent one is still `announcedOnly`.
   */
  proposalRecorded?: boolean;
  /**
   * Verified writes from EARLIER in this conversation, persisted on assistant
   * messages (`appliedWrites`). A question turn — "did you update RFI-031?" —
   * is answered truthfully against these, so a real write is never corrected
   * and a claimed one that never happened still is.
   */
  conversationWrites?: AppliedWriteRecord[];
  /**
   * Verified actions read from the app's own Activity ledger, when the caller
   * consulted it. This is what lets a true narration of autonomous work ("ég
   * uppfærði áhættuna í gær") survive without vouching for a fabrication.
   */
  ledgerWrites?: AppliedWriteRecord[];
  /** The same records as `appliedTools`, with their references. Preferred. */
  appliedWrites?: AppliedWriteRecord[];
  /**
   * Stage 4 — EVERY action the turn executed, applied OR not, with its
   * structured outcome (target identity, operation effect, refusal code).
   *
   * This is what closes the cross-target / cross-project / partial-batch false
   * clearance: a generic "I updated it." may only be cleared when the verified
   * outcomes for THIS turn support it AND no contradictory refused/stale write
   * of the same family and object exists beside it. `appliedWrites` alone cannot
   * see the write that failed on Row A while Row B succeeded.
   */
  executedEvidence?: AppliedWriteRecord[];
  /**
   * Stage 4 (cross-project remediation) — the application-owned claim scope for
   * this turn. See `ClaimScope`. When omitted the verifier has no trusted
   * project/target to compare against, so a reference-bearing claim is only
   * cleared by exact canonical-id correspondence or by identity-less legacy
   * evidence — never by a bare visible-reference match.
   */
  claimScope?: ClaimScope;
  /**
   * Attachment reads this turn executed, with their extraction status — the
   * evidence for a read claim ("I read the PDF"). Omitted/empty means no
   * attachment was read this turn, so a read claim cannot be supported.
   */
  attachmentReads?: AttachmentReadRecord[];
  /**
   * Did a tool this turn REFUSE — i.e. return `metadata.notApplied` or
   * `metadata.isError` (3.76.2)?
   *
   * METADATA-derived, never text-derived. It is the gate on reading the
   * `wasApplied()` contract sentence out of `trustedText`, because that field
   * carries app-authored receipts that EMBED tool results, and a tool result can
   * be an untrusted document. Without the gate a PDF containing "Nothing was
   * changed." suppressed a correction; see `alreadySaysUnchanged`.
   */
  toolRefusalReported?: boolean;
  /**
   * The user's own message. An affirmative answer to a question about the past
   * ("Did you create the task?" → "Yes.") claims the change the QUESTION names.
   */
  userMessage?: string;
  /**
   * CURRENT-APPLICATION-STATE questions detected in the user's message, each
   * with the application's own read beside it.
   *
   * This is a different question from a completed-change claim: "Do I have any
   * active Missions?" is not about a write at all. The read is application
   * evidence (or `null` when it failed); model memory is never evidence. An
   * absence claim that contradicts it — or is made with no usable read — earns
   * the state correction below. Ordinary conversation supplies nothing here.
   */
  stateQuestions?: Array<{ question: StateQuestion; evidence: StateEvidence | null }>;
}

export interface ClaimVerdict {
  /** The answer claims a COMPLETED change that no tool made. */
  fabricated: boolean;
  /**
   * The answer announces an IMMINENT change — "I will now close the RFI" — and
   * no tool acted. Not a lie, but the user is left believing something is in
   * progress when the turn is over and nothing happened.
   */
  announcedOnly: boolean;
  /**
   * The user asked for a change, the turn never even attempted one, and the
   * answer does not mention that — it just shows something else.
   */
  unattempted: boolean;
  /**
   * The unsupported claim was an AFFIRMATIVE answer ("Yes.") to a question about
   * the past, not a sentence stating the change — reported with
   * `unsupportedAffirmationNotice`, which says what is actually known: nothing
   * in the record supports it (the user may have done it themselves outside
   * this conversation; Atlas cannot vouch for it).
   */
  affirmedOnly?: boolean;
  /**
   * A write DID apply this turn — it was just not one that vouches for the claim.
   *
   * This exists because the correction must not lie in the other direction. The
   * standard fabrication notice says "no tool ran and nothing was changed", which
   * is exactly right when nothing happened and false when Atlas edited the
   * document and then announced it had PUBLISHED it. The independent review made
   * that case reachable: until the participle taxonomy was fixed, an Icelandic
   * "hefur verið birt" resolved to the update family and any edit cleared it.
   */
  wroteSomethingElse?: boolean;
  /**
   * Set when the unsupported claim was an attachment READ claim (3.76.0).
   *
   * The correction is then about the READ, not about a write: it must not say
   * "no tool ran" (a read tool did run) and must not say "nothing was changed"
   * (an unrelated write may have applied in the same turn). `partial` = a
   * completeness claim the extraction cannot support; `unread` = a read claim
   * with no readable document behind it.
   */
  readMismatch?: 'partial' | 'unread';
  /**
   * A current-state ABSENCE claim the application's own read contradicts, or one
   * made with no usable read. `null`/absent means either no state question was
   * asked, or the records genuinely contain none.
   *
   * Kept separate from `fabricated`: nothing was claimed to have CHANGED. The
   * failure is a false statement about what EXISTS, and the correction says what
   * the records actually hold.
   */
  stateAbsence?: StateAbsenceFinding;
  /** What was detected, for diagnostics and tests. */
  claims: DetectedClaim[];
  /** The claim language that produced a verdict, when one fired. */
  matched?: string;
  reason: string;
}

/** The `wasApplied()` contract sentence — never say "nothing changed" twice. */
const ALREADY_SAYS_UNCHANGED = /nothing was changed\./i;

/**
 * Naming the FILE an answer read is not claiming a change to the correspondence
 * register.
 *
 * 3.75.0 gave the `email` register the attachment vocabulary in `intent.ts` —
 * correct there, because that classifier decides which TOOLS a local turn is
 * offered and `read_attachment` belongs with the other mailbox senses. This
 * classifier borrows the same function for a different question ("what KIND of
 * record does this sentence claim to have changed?"), and there the words are
 * wrong: there is no attachment WRITE tool at all, so an attachment mention can
 * never be proven by any record. The effect was a truthful answer corrected as a
 * fabrication — "I have updated it with the data from the attached PDF" after a
 * real `edit_artifact` classified as `email`, matched no applied write's class,
 * and earned `mismatchedClaimNotice`. At 3.74.1 those words named no register at
 * all, so stripping them here RESTORES the frozen behaviour rather than relaxing
 * it: a genuine correspondence-register claim still says "email" / "tölvupóst" /
 * "inbox" / "mail" and is still constrained.
 */
const ATTACHMENT_WORDS =
  /(?<!\p{L})(?:viðheng\p{L}*|fylgiskjal\p{L}*|fylgiskjöl\p{L}*|meðfylgjandi)|\battachments?\b|\battached\b/giu;

/**
 * The KIND of record a text is about — register classes, with the two document
 * registers (Notebook sources and authored artifacts) folded into one class,
 * because "the document" names either.
 */
function objectClassesOfText(text: string): Set<string> {
  const out = new Set<string>();
  const subject = String(text ?? '').replace(ATTACHMENT_WORDS, ' ');
  for (const register of classifyTurn(subject).registers) {
    out.add(register === 'notebook' || register === 'artifact' ? 'document' : register);
  }
  return out;
}

/** The kind of record a write tool changes — derived from its name. */
function objectClassesOfTool(tool: string): Set<string> {
  const key = toolGroupKey(String(tool ?? '').toLowerCase());
  const out = new Set<string>();
  for (const spec of REGISTERS) {
    if (spec.groupKeys.includes(key)) {
      out.add(spec.id === 'notebook' || spec.id === 'artifact' ? 'document' : spec.id);
    }
  }
  return out;
}

function intersects(a: Set<string>, b: Set<string>): boolean {
  for (const value of a) if (b.has(value)) return true;
  return false;
}

function normaliseRef(ref: string): string {
  return String(ref ?? '')
    .toLowerCase()
    .replace(/[\s\-_./]+/g, '')
    .replace(/(\D)0+(?=\d)/g, '$1');
}

interface EvidenceRecord extends AppliedWriteRecord {
  classes: Set<string>;
  /** The canonical target the action resolved to, when the app knew it. */
  targetId?: string;
  /** The project the target belongs to, when the app knew it. */
  projectId?: string;
  /** The canonical target KIND (e.g. `rfi`, `risk`), when the app knew it. */
  kind?: string;
}

/**
 * Status values that mean "no longer open" across the registers' own
 * vocabularies. A "closed"/"completed"/"approved" claim needs the write to have
 * actually set one of these — a title-only update must not clear it (Phase 6).
 */
const CLOSE_LIKE_STATUS = new Set([
  'closed',
  'answered',
  'mitigated',
  'accepted',
  'completed',
  'done',
  'archived',
  'cancelled',
  'rejected',
  'approved',
  'superseded',
  'issued',
  'delivered',
  'resolved',
  'withdrawn',
]);

const REOPEN_LIKE_STATUS = new Set([
  'open',
  'reopened',
  'in_progress',
  'under_review',
  'submitted',
  'todo',
  'draft',
  'planning',
  'active',
  'mitigating',
  'occurred',
  'revise_resubmit',
]);

/**
 * Does the operation effect prove this claim's specific action?
 *
 * `updated`/`changed` are proven by any update; `closed`/`completed`/`approved`/
 * `reopened` are STATUS transitions and are proven only when the write actually
 * set a status in the right direction. When the record carries no effect
 * information at all (legacy evidence, or a read) the family check stands — the
 * tolerant direction for records that predate this contract. When effects ARE
 * present and no status was set, the claim is NOT proven: a title-only update is
 * not a close.
 */
function effectProvesAction(action: ClaimAction, effects: ClaimOperationEffects | undefined): boolean {
  if (action !== 'closed' && action !== 'completed' && action !== 'approved' && action !== 'reopened') {
    return true;
  }
  if (!effects) return true;
  const status = String(effects.status ?? '').toLowerCase();
  if (!status) return false;
  return action === 'reopened' ? REOPEN_LIKE_STATUS.has(status) : CLOSE_LIKE_STATUS.has(status);
}

function claimAcceptsToolFamily(claim: DetectedClaim, tool: string): boolean {
  if (claim.accepts.includes(writeFamilyOf(tool))) return true;
  // A file-producing annotation is BOTH a create (a new document) and an update
  // (the page was marked). Accept either claim shape; the write itself is
  // verified and persisted by the handler.
  if (tool === 'annotate_pdf') {
    return claim.accepts.includes('create') || claim.accepts.includes('update') || claim.accepts.includes('generate');
  }
  return false;
}

/** Do two evidence records provably concern the same row? */
function sameTargetIdentity(a: EvidenceRecord, b: EvidenceRecord): boolean {
  if (a.targetId && b.targetId) return normaliseRef(a.targetId) === normaliseRef(b.targetId);
  const ar = (a.refs ?? []).map(normaliseRef).filter(Boolean);
  const br = (b.refs ?? []).map(normaliseRef).filter(Boolean);
  return ar.length > 0 && br.length > 0 && ar.some((x) => br.includes(x));
}

/** Does the evidence carry any application-owned canonical identity at all? */
function recordHasCanonicalIdentity(record: EvidenceRecord): boolean {
  return !!record.targetId || !!record.projectId;
}

/** Lower-case, separator-free form of a canonical kind, for comparison. */
function normaliseKind(kind: string | undefined): string {
  return String(kind ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Kinds that are different spellings of one register. `targetKindOf` yields
 * `change_order` while `REGISTER_KINDS` yields `changeOrder`; a coordination
 * target is `coordination` from the register but `coordination_interface` /
 * `coordination_milestone` from the tool name. An alias mismatch would refuse a
 * legitimate write, so they collapse here rather than in the matcher.
 */
const KIND_ALIASES: Record<string, string> = {
  changeorder: 'changeorder',
  coordinationinterface: 'coordination',
  coordinationmilestone: 'coordination',
};

function canonKind(kind: string | undefined): string {
  const n = normaliseKind(kind);
  return KIND_ALIASES[n] ?? n;
}

type ScopeVerdict = 'match' | 'mismatch' | 'undetermined';

/**
 * Compare the application-owned CLAIM scope with ONE evidence record.
 *
 * PRECEDENCE (the release contract):
 *   1. PROJECT       — a trusted project on both sides that differs is a hard NO.
 *   2. CANONICAL TARGET — a trusted target id on both sides that differs is a
 *      hard NO. Canonical identity outranks display identity, so a visible
 *      reference can never be used once these two disagree.
 *   3. ENTITY KIND   — both sides known and incompatible is a hard NO.
 *
 * Otherwise: `match` when a trusted identity on BOTH sides agrees (so a display
 * reference may support it), `undetermined` when one side lacks the identity
 * (so a display reference may NOT — that is the cross-project hole).
 */
function scopeVerdict(
  scope: ClaimScope | undefined,
  record: EvidenceRecord,
  opts: { ignoreTarget?: boolean } = {}
): ScopeVerdict {
  if (!scope) return 'undetermined';
  if (scope.projectId && record.projectId && scope.projectId !== record.projectId) {
    return 'mismatch';
  }
  if (!opts.ignoreTarget && scope.targetId && record.targetId && scope.targetId !== record.targetId) {
    return 'mismatch';
  }
  if (scope.targetKind && record.kind) {
    const a = canonKind(scope.targetKind);
    const b = canonKind(record.kind);
    if (a && b && a !== b) return 'mismatch';
  }
  if (!opts.ignoreTarget && scope.targetId && record.targetId) return 'match';
  if (scope.projectId && record.projectId) return 'match';
  return 'undetermined';
}


/**
 * Does the evidence vouch for this claim?
 *
 * Four scopes, each one closing a hole the earlier versions left open:
 *
 *   • **Family** (`claims.ts`): a "published" claim needs a publish, a "closed"
 *     claim an update that actually set a closing status.
 *   • **Object**: when the claim's sentence names a kind of record ("Task
 *     created", "the document"), only a write to that kind vouches for it.
 *   • **Row / identity (Stage 4)**: a claim that names a reference is cleared
 *     ONLY by a write carrying a corresponding canonical target. Evidence with
 *     no target identity is NEVER a wildcard for a target-scoped claim — that
 *     permissiveness is what let a write to Row B clear a claim about Row A.
 *   • **Project + canonical target (cross-project remediation)**: identity is
 *     compared through `scopeVerdict` — a project or canonical-target
 *     contradiction is a hard NO, and a bare visible-reference match clears a
 *     target-scoped claim ONLY when trusted scope on BOTH sides agrees. Two live
 *     projects routinely both hold an `RFI-01`, so `refsAgree` alone proves
 *     nothing. Identity-less LEGACY evidence (refs only, no project/target) keeps
 *     its reference match, so records that predate this contract do not regress.
 *
 * Two standards, because the two kinds of evidence answer different questions.
 * **This turn's applied writes** vouch for the ACTION. **Earlier writes in the
 * conversation** vouch for the ROW, and must agree on a reference or a subject
 * word — or be the only write in the conversation (an unambiguous antecedent).
 *
 * A GENERIC claim ("I updated it.") is cleared by this turn's verified set only
 * when that set is unambiguous: no refused/stale write of the same family and
 * object concerns a different row, and the applied rows do not span projects.
 */
function claimHasEvidence(
  claim: DetectedClaim,
  anchorRefs: string[],
  evidence: EvidenceRecord[],
  subject: Set<string>,
  refusedWrites: EvidenceRecord[],
  scope: ClaimScope | undefined
): boolean {
  const claimClasses = objectClassesOfText(claim.sentence);
  const sameObject = (record: EvidenceRecord) =>
    claimClasses.size === 0 || record.classes.size === 0 || intersects(claimClasses, record.classes);
  // Only the references that are OF this record's kind constrain it.
  const refsFor = (record: EvidenceRecord) =>
    anchorRefs.filter((ref) => {
      const refClasses = objectClassesOfText(ref);
      return refClasses.size === 0 || record.classes.size === 0 || intersects(refClasses, record.classes);
    });
  const refsAgree = (record: EvidenceRecord, refs: string[]) => {
    const recordRefs = (record.refs ?? []).map(normaliseRef).filter(Boolean);
    return refs.some((r) => recordRefs.includes(normaliseRef(r)));
  };
  const idAgrees = (record: EvidenceRecord, refs: string[]) => {
    const targetId = record.targetId;
    return !!targetId && refs.some((r) => normaliseRef(r) === normaliseRef(targetId));
  };

  const candidates = evidence.filter(
    (r) =>
      isWriteTool(r.tool) &&
      claimAcceptsToolFamily(claim, r.tool) &&
      sameObject(r) &&
      effectProvesAction(claim.action, r.effects)
  );
  const turnRecords = candidates.filter((r) => (r.source ?? 'turn') === 'turn');
  const earlierRecords = candidates.filter((r) => (r.source ?? 'turn') !== 'turn');
  // `distinctProjects.size === 1` means only that the EVIDENCE SET is
  // internally single-project. It does NOT establish that this is the CLAIM's
  // project — that comparison is `scopeVerdict` below, separately. Kept as the
  // evidence-set ambiguity guard for the generic branch.
  const distinctProjects = new Set(turnRecords.map((r) => r.projectId).filter(Boolean));

  // 1. This turn's writes, target-scoped first.
  for (const record of turnRecords) {
    const refs = refsFor(record);
    if (refs.length > 0) {
      // The claim names a row of this kind. Project / canonical-target
      // contradictions are decided FIRST, and a display reference is only ever
      // supporting evidence — never a substitute for trusted correspondence.
      const sv = scopeVerdict(scope, record);
      if (sv === 'mismatch') continue;
      if (idAgrees(record, refs)) return true;
      if ((record.refs ?? []).length > 0 && refsAgree(record, refs)) {
        // Trusted scope confirms the row: the reference match stands.
        if (sv === 'match') return true;
        // Trusted correspondence is undetermined and the evidence carries
        // application-owned identity — a bare reference match is NOT enough.
        // This is the cross-project false-clearance guard (and the no-scope
        // conservative fallback).
        if (recordHasCanonicalIdentity(record)) continue;
        // Legacy, identity-less evidence: the reference match stands.
        if (distinctProjects.size > 1) continue;
        return true;
      }
      continue;
    }

    // 2. Generic for this record. A scoped target the evidence CONTRADICTS is
    // never a candidate (Risk A scope must not be cleared by a Risk-B write) —
    // except for a CREATE claim, whose new row's id could not be known before
    // the turn, so the app's grounded existing row must not contradict it.
    const sv = scopeVerdict(scope, record, { ignoreTarget: claim.accepts.includes('create') });
    if (sv === 'mismatch') continue;
    // Clear only when the turn's verified set is unambiguous about the row: no
    // contradictory refused write of the same family/object concerns a different
    // row, and the applied rows do not span projects.
    if (distinctProjects.size > 1) continue;
    const contradictory = refusedWrites.some(
      (r) =>
        !sameTargetIdentity(r, record) &&
        claimAcceptsToolFamily(claim, r.tool) &&
        sameObject(r) &&
        effectProvesAction(claim.action, r.effects)
    );
    if (!contradictory) return true;
  }

  // 3. Earlier writes: a reference of the record's kind must agree. A scope that
  // CONTRADICTS the record's project/target still refuses, but an earlier
  // conversation write is established context — its own reference match stands,
  // so a truthful "yes, I updated it" about a recorded write is never corrected
  // merely because this turn named no project.
  for (const record of earlierRecords) {
    const refs = refsFor(record);
    if (refs.length === 0 || (record.refs ?? []).length === 0) continue;
    if (scopeVerdict(scope, record) === 'mismatch') continue;
    if (idAgrees(record, refs)) return true;
    if (refsAgree(record, refs)) return true;
  }

  // 4. No reference to go on.
  const anyApplicableRef = earlierRecords.some((r) => refsFor(r).length > 0);
  if (!anyApplicableRef) {
    // A shared subject word is evidence of the same row.
    for (const record of earlierRecords) {
      for (const ref of record.refs ?? []) {
        if (subjectWords(ref).some((w) => subject.has(w))) return true;
      }
    }
    // Exactly one distinct write tool in the conversation: the antecedent is
    // unambiguous, so "yes, I updated it" is cleared by it.
    const allEarlierWrites = evidence.filter((r) => (r.source ?? 'turn') !== 'turn' && isWriteTool(r.tool));
    const distinct = new Set(allEarlierWrites.map((r) => r.tool));
    if (distinct.size === 1 && earlierRecords.length > 0) return true;
  }

  return false;
}

/** Content words for the subject-overlap test. */
function subjectWords(text: string): string[] {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 5)
    .map((w) => w.replace(/(?:anna|inni|aði|að|na|ar|ir|um|s|u|i|a|t)$/u, ''));
}

/**
 * Does the structured extraction state support this read claim?
 *
 * `complete` supports any read claim. `partial` supports a plain read claim but
 * NOT a completeness claim — the 3.75.1 half-scanned-PDF defect is exactly a
 * model answering about pages it was never shown. Every other status means no
 * document was read, so no read claim stands.
 */
function readClaimStatus(
  claim: DetectedClaim,
  reads: AttachmentReadRecord[]
): { supported: boolean; mismatch?: 'partial' | 'unread' } {
  const statuses = reads.map((r) => String(r?.status ?? '').toLowerCase());
  const readStatuses = statuses.filter((s) => s === 'complete' || s === 'partial');
  if (readStatuses.length === 0) return { supported: false, mismatch: 'unread' };
  if (!claim.completeness || readStatuses.includes('complete')) return { supported: true };
  return { supported: false, mismatch: 'partial' };
}

function checkTurnClaimCore(input: ClaimCheckInput): ClaimVerdict {
  const text = String(input.modelText ?? '');
  const trusted = String(input.trustedText ?? '');
  /**
   * The `wasApplied()` contract sentence may have been written by the MODEL
   * ("I could not find that RFI. Nothing was changed.") or by the APP (a
   * resolver refusal composed into the confirmation). Either way the user has
   * been told once — but only app TEXT can carry it on the app side; app text
   * is never scanned for claims.
   *
   * 3.76.2 (independent review): the app side is gated on a REFUSAL having been
   * reported, and that fact is metadata-derived (`notApplied` / `isError`),
   * never text-derived. `trustedText` is app-AUTHORED but not app-ORIGINATED
   * throughout: `buildNaturalConfirmation` embeds the tool result verbatim, so a
   * successful `read_attachment` puts the extracted DOCUMENT in it. A file
   * containing the sentence — a revision table reading "Rev A — Nothing was
   * changed.", or a mail quoting one of Atlas's own corrections — therefore
   * suppressed the `unattempted` notice the user was owed: untrusted source data
   * steering a correction gate, which is precisely what this phase's ownership
   * boundary exists to prevent (reproduced on 3.75.1 and on 3.76.1).
   *
   * `appliedTools` cannot be the discriminator, because `wasApplied()` keys on
   * the same sentence: that read is itself recorded as not-applied (measured).
   * Result metadata is independent of the body, so it is the one signal a
   * document cannot forge. A refusal that carries no metadata flag simply leaves
   * the notice in place — the strict direction.
   */
  const alreadySaysUnchanged = () =>
    ALREADY_SAYS_UNCHANGED.test(text) ||
    (input.toolRefusalReported === true && ALREADY_SAYS_UNCHANGED.test(trusted));

  const ok = (reason: string, claims: DetectedClaim[] = []): ClaimVerdict => ({
    fabricated: false,
    announcedOnly: false,
    unattempted: false,
    claims,
    reason,
  });

  // Silence is not a lie. An empty turn is handled by the escalation path —
  // and a turn with ONLY app text (a listing the tool produced) is not silent:
  // the unattempted gate below still gets to judge it.
  if (!text.trim() && !trusted.trim()) return ok('no answer text');

  const question = String(input.userMessage ?? '');
  const pastQuestion = !!question && isPastActionQuestion(question);
  const stated = detectChangeClaims(text);
  // "Did you create the task?" → "Yes." claims the task was created, with no
  // change verb anywhere in the answer. Added only for actions the answer did
  // not already state (a stated claim is the stronger form).
  const affirmed = detectAffirmedQuestionClaims(question, text, pastQuestion).filter(
    (c) => !stated.some((s) => s.action === c.action)
  );
  const claims = [...stated, ...affirmed];

  // This turn's evidence, ONCE. 3.69.0 added every applied tool twice — once
  // from `appliedWrites` (with its references) and once from `appliedTools`
  // (with none) — and a reference-less turn record clears any claim of its
  // family, so a write to RFI-030 vouched for "I updated RFI-031".
  const turnEvidence: AppliedWriteRecord[] =
    input.appliedWrites && input.appliedWrites.length > 0
      ? input.appliedWrites.map((r) => ({ ...r, source: r.source ?? ('turn' as const) }))
      : (input.appliedTools ?? []).map((tool) => ({ tool, source: 'turn' as const }));
  const executedEvidence = input.executedEvidence ?? [];
  const withIdentity = (r: AppliedWriteRecord): EvidenceRecord => ({
    ...r,
    classes: objectClassesOfTool(r.tool),
    targetId: r.outcome?.target?.id,
    projectId: r.outcome?.target?.projectId,
    kind: r.outcome?.target?.kind ?? targetKindOf(r.tool),
  });
  const evidence: EvidenceRecord[] = [
    ...turnEvidence,
    ...(input.conversationWrites ?? []).map((r) => ({ ...r, source: 'conversation' as const })),
    ...(input.ledgerWrites ?? []).map((r) => ({ ...r, source: 'ledger' as const })),
  ].map(withIdentity);
  // Writes that RAN and did not apply — the evidence `appliedWrites` cannot see,
  // and the reason a generic "I updated it." is not cleared when Row A failed and
  // Row B succeeded in the same turn. Reads are excluded: a failed read is not a
  // refused write, and `writeFamilyOf` would otherwise classify it as `update`.
  const refusedWrites: EvidenceRecord[] = executedEvidence
    .filter((r) => r.applied === false && isWriteTool(r.tool))
    .map(withIdentity);
  const hasWriteEvidence = turnEvidence.some((r) => isWriteTool(r.tool));
  const attachmentReads = input.attachmentReads ?? [];

  if (claims.length === 0) {
    // What the answer claims nothing about. Three shapes remain, in the order
    // of how badly the user is misled: an imminent announcement that never
    // happened, an offer or question (the RIGHT answer to an ambiguous ask),
    // and — only on a confidently-classified write turn — a request that was
    // never even attempted.
    const imminent = detectImminentIntent(text);
    if (imminent && !hasWriteEvidence) {
      return {
        fabricated: false,
        announcedOnly: true,
        unattempted: false,
        claims: [],
        matched: imminent.text,
        reason: 'the answer announces an imminent change, but no write tool was applied',
      };
    }

    if (hasOfferOrQuestion(text)) {
      return ok('the answer offers or asks rather than reports');
    }

    const attempted = (input.executedTools ?? []).some(isWriteTool);
    if (
      input.intent.verb === 'write' &&
      !attempted &&
      !input.proposalRecorded &&
      !alreadySaysUnchanged()
    ) {
      return {
        fabricated: false,
        announcedOnly: false,
        unattempted: true,
        claims: [],
        reason: 'the user asked for a change and no write tool was attempted',
      };
    }
    if (input.intent.verb === 'read' || input.intent.verb === 'analyze') {
      return ok('a read/analyze turn — narrating history is expected');
    }
    return ok('the answer claims no completed change');
  }

  /**
   * Which references anchor a claim.
   *
   * The ones its OWN sentence names ("RFI-031 was updated"). A claim that names
   * none is anchored to the rows the USER named — which is what makes "Did you
   * update RFI-031?" → "Yes, I updated it." checkable — but only for a change to
   * an EXISTING row: a creation names the row it made, so the user's reference to
   * a different row must not be read as its target ("lokaðu RFI-031 og búðu til
   * verkþátt" is two legitimate writes).
   */
  const anchorsFor = (claim: DetectedClaim): string[] => {
    const own = extractReferences(claim.sentence);
    if (own.length > 0) return own;
    if (claim.accepts.includes('create') || claim.family === 'schedule' || claim.family === 'send') return [];
    return input.intent.references ?? [];
  };

  // A completed-change claim is the worse failure, so it is tested first. The
  // first UNSUPPORTED completion claim decides the verdict; a supported one does
  // not silence an unsupported one elsewhere in the same answer. Read claims
  // take their own evidence path (extraction status), never the write families.
  let unsupported: DetectedClaim | undefined;
  let readMismatch: 'partial' | 'unread' | undefined;
  for (const c of claims) {
    if (c.action === 'read') {
      const status = readClaimStatus(c, attachmentReads);
      if (!status.supported) {
        unsupported = c;
        readMismatch = status.mismatch;
        break;
      }
      continue;
    }
    if (
      !claimHasEvidence(
        c,
        anchorsFor(c),
        evidence,
        new Set([...subjectWords(c.sentence), ...(c.affirmed ? subjectWords(question) : [])]),
        refusedWrites,
        input.claimScope
      )
    ) {
      unsupported = c;
      break;
    }
  }
  if (unsupported) {
    // Did ANY write apply this turn? If so the claim is still unsupported, but
    // "no tool ran" would be a false statement about the app's own state.
    const appliedThisTurn = evidence.some((r) => (r.source ?? 'turn') === 'turn' && isWriteTool(r.tool));
    return {
      fabricated: true,
      announcedOnly: false,
      unattempted: false,
      affirmedOnly: unsupported.affirmed === true,
      ...(readMismatch ? { readMismatch } : {}),
      ...(appliedThisTurn && !unsupported.affirmed && !readMismatch ? { wroteSomethingElse: true } : {}),
      claims,
      matched: unsupported.text,
      reason: unsupported.affirmed
        ? `the answer affirmed a change (${unsupported.action}) that nothing in the record supports`
        : readMismatch === 'partial'
          ? 'the answer claims a COMPLETE read of an attachment that was only partially extracted'
          : readMismatch === 'unread'
            ? 'the answer claims to have read an attachment, but no readable document was opened'
            : appliedThisTurn
              ? `the answer reports a completed change (${unsupported.action}) that no applied write supports — a different kind of write did apply`
              : `the answer reports a completed change (${unsupported.action}), but no write tool was applied`,
    };
  }

  // "I will now close the RFI …" — an intention the turn never carried out.
  // Only when nothing the answer DID claim contradicts it: a supported
  // completion claim means the turn acted, whatever its closing sentence says.
  const imminent = detectImminentIntent(text);
  const writeEvidence = evidence.filter((r) => isWriteTool(r.tool));
  if (imminent && writeEvidence.length === 0) {
    return {
      fabricated: false,
      announcedOnly: true,
      unattempted: false,
      claims,
      matched: imminent.text,
      reason: 'the answer announces an imminent change, but no write tool was applied',
    };
  }

  // Everything the answer claims is supported by app evidence — but the turn
  // still may never have reached for the verb the user asked for.
  if (input.intent.verb === 'write') {
    const attempted = (input.executedTools ?? []).some(isWriteTool);
    const applied = writeEvidence.length > 0;
    if (!attempted && !applied && !input.proposalRecorded && !alreadySaysUnchanged()) {
      return {
        fabricated: false,
        announcedOnly: false,
        unattempted: true,
        claims,
        reason: 'the user asked for a change and no write tool was attempted',
      };
    }
  }

  return ok('every claimed change is supported by an applied write', claims);
}

/**
 * THE one entry point.
 *
 * The completed-change verdict is unchanged — this wrapper only adds the
 * orthogonal current-state judgement, so no early return inside the core can
 * bypass it. A turn that asked "Do I have any active Missions?" and answered
 * "none" is judged against the application's own read even when the answer
 * claims no change at all; a turn that asked nothing pays nothing.
 */
export function checkTurnClaim(input: ClaimCheckInput): ClaimVerdict {
  const verdict = checkTurnClaimCore(input);
  const entries = input.stateQuestions ?? [];
  if (entries.length === 0) return verdict;
  for (const { question, evidence } of entries) {
    const finding = detectStateAbsence(input.modelText, question, evidence ?? null);
    if (finding) return { ...verdict, stateAbsence: finding };
  }
  return verdict;
}

/**
 * Which thing a failed write was about — a canonical register row, or a durable
 * document. The VERDICT is family-blind (a write that did not happen is a write
 * that did not happen); the NOTICE is not: register wording asks for "the
 * reference number or the exact title of the row", which is right for the seven
 * register updates and wrong for an Artifact create/update/publish.
 */
export type ClaimWriteFamily = 'register' | 'artifact' | 'read_only';

/**
 * What the user is told instead.
 *
 * Deliberately blunt, bilingual, and it names the failure rather than hiding it.
 * A vague "something went wrong" would leave the PM unsure whether the register
 * moved, which is the state this whole guard exists to prevent — they must come
 * away certain that **nothing changed**.
 *
 * Ends with the `wasApplied()` contract sentence so every downstream reader —
 * the action log, the Telegram bridge, `executionLayer.isErrorContent` — already
 * treats it as not-applied without a new convention.
 */
/**
 * For an intention that was never carried out.
 *
 * Distinct wording from `fabricationNotice`, because the failures are
 * different and telling them apart is what lets the user judge whether Atlas
 * is confused or merely unable: one says "I told you it was done and it was
 * not", the other says "I said I would and then didn't".
 *
 * `toolsRan` (3.76.1, adversarial pre-review): an announcement can follow a
 * READ the turn really executed — "list_rfis → I will now close the RFI"
 * (3.51.0's transcript) — so "no tool ran" would be a false statement about the
 * app's own state. The distinction the guard owes is *no tool ran* vs *no
 * mutation applied*; the contract sentence "Nothing was changed." stays in both
 * variants because `wasApplied()` and every downstream reader key on it.
 */
export function unfulfilledIntentNotice(
  language: TurnIntent['language'],
  toolsRan = false,
  family: ClaimWriteFamily = 'register'
): string {
  if (family === 'artifact') {
    if (language === 'is') {
      return toolsRan
        ? '\n\n⚠️ **Athugið:** Ég sagðist ætla að búa til skjalið en framkvæmdi það ekki — tólin sem ég keyrði breyttu ' +
            'engu og ekkert skjal var stofnað eða breytt. Biddu mig aftur og ég bý það til. Nothing was changed.'
        : '\n\n⚠️ **Athugið:** Ég sagðist ætla að búa til skjalið en framkvæmdi það ekki — ekkert tól var keyrt og ' +
            'ekkert skjal var stofnað eða breytt. Biddu mig aftur og ég bý það til. Nothing was changed.';
    }
    return toolsRan
      ? '\n\n⚠️ **Note:** I said I would create the document and then did not — the tools I ran changed nothing and ' +
          'no document was created or changed. Ask me again and I will actually create it. Nothing was changed.'
      : '\n\n⚠️ **Note:** I said I would create the document and then did not — no tool ran and no document was ' +
          'created or changed. Ask me again and I will actually create it. Nothing was changed.';
  }
  if (language === 'is') {
    return toolsRan
      ? '\n\n⚠️ **Athugið:** Ég sagðist ætla að gera þetta en framkvæmdi það ekki — tólin sem ég keyrði breyttu engu og skráin stendur óbreytt. ' +
          'Biddu mig aftur og ég geri það. Nothing was changed.'
      : '\n\n⚠️ **Athugið:** Ég sagðist ætla að gera þetta en framkvæmdi það ekki — ' +
          'ekkert tól var keyrt og skráin stendur óbreytt. Biddu mig aftur og ég geri það. ' +
          'Nothing was changed.';
  }
  return toolsRan
    ? '\n\n⚠️ **Note:** I said I would do that and then did not — the tools I ran changed nothing and the ' +
        'register is unchanged. Ask me again and I will actually do it. ' +
        'Nothing was changed.'
    : '\n\n⚠️ **Note:** I said I would do that and then did not — no tool ran and the ' +
        'register is unchanged. Ask me again and I will actually do it. ' +
        'Nothing was changed.';
}

/**
 * For a request that was never acted on.
 *
 * Distinct again from the other two, because what the user has to do next is
 * different. A fabrication means "do not trust what I just said"; an unfulfilled
 * intent means "ask me again". This one means "I showed you something instead of
 * doing it" — so it names the row-identifying detail that gets it done in one
 * step, which is exactly what the seven register update tools now accept.
 *
 * `family` (3.78.1): the row-identifying detail is right for a REGISTER write
 * and wrong for a document. Reported live: the first construction pilot asked
 * for a Work Product and was told "give me the reference number or the exact
 * title of the row" — there was no row, none was wanted, and the answer sent
 * the user looking for one. An artifact notice says the document was not
 * created and offers the one-step recovery that exists: ask again.
 */
export function unattemptedWriteNotice(
  language: TurnIntent['language'],
  family: ClaimWriteFamily = 'register'
): string {
  if (family === 'artifact') {
    if (language === 'is') {
      return (
        '\n\n⚠️ **Athugið:** Þú baðst um vinnuskjal og ég bjó það ekki til — ég sótti bara upplýsingar. ' +
        'Ekkert skjal var stofnað eða breytt. Biddu mig aftur og ég bý það til. ' +
        'Nothing was changed.'
      );
    }
    return (
      '\n\n⚠️ **Note:** You asked for a Work Product and I did not create it — I only looked things up. ' +
      'No document was created or changed. Ask me again and I will create it. ' +
      'Nothing was changed.'
    );
  }
  if (language === 'is') {
    return (
      '\n\n⚠️ **Athugið:** Þú baðst um breytingu en ég framkvæmdi hana ekki — ég sótti bara ' +
      'upplýsingar. Skráin stendur óbreytt. Segðu mér númerið eða nákvæmt heiti færslunnar ' +
      '(eða auðkennið úr listanum hér að ofan) og ég geri það. ' +
      'Nothing was changed.'
    );
  }
  return (
    '\n\n⚠️ **Note:** You asked for a change and I did not make it — I only looked things up. ' +
    'The register is unchanged. Give me the reference number or the exact title of the row ' +
    '(or its id from the list above) and I will do it. ' +
    'Nothing was changed.'
  );
}

/**
 * For a false statement about what EXISTS — the counterpart to a fabricated
 * completion claim, on the read side.
 *
 * The application read its own records after the answer. `present` means the
 * records hold matching rows and the prose said there were none; `unread` means
 * the read failed or could not be performed, so absence was never proven. Both
 * end with the `wasApplied()` contract sentence, like every other correction, so
 * the action log and every downstream reader already classify them correctly.
 */
export function stateAbsenceNotice(
  language: TurnIntent['language'],
  finding: StateAbsenceFinding,
): string {
  const domain =
    finding.domain === 'commitments'
      ? { en: 'Missions, Watches or reminders', is: 'Missions, vaktir eða áminningar' }
      : finding.domain === 'tasks'
        ? { en: 'tasks', is: 'verkefnaatriði' }
        : { en: 'pending approvals', is: 'samþykktir í bið' };

  if (finding.kind === 'present') {
    if (language === 'is') {
      return (
        `\n\n⚠️ **Athugið:** Núverandi skrár segja annað: ${finding.facts}. ` +
        `Þær styðja ekki að ekkert sé til í flokknum ${domain.is}. Engu var breytt.`
      );
    }
    return (
      `\n\n⚠️ **Note:** The current records say otherwise: ${finding.facts}. ` +
      `They do not support saying there are none in ${domain.en}. Nothing was changed.`
    );
  }

  const reason = finding.reason || (language === 'is' ? 'lestur tókst ekki' : 'the read failed');
  if (finding.scope === 'unknown') {
    // "in this project" with no project binding: the honest answer names the
    // missing scope and asks for it. It must not pick a project, and it must not
    // list any project's records.
    if (language === 'is') {
      return (
        `\n\n⚠️ **Athugið:** Spurningin vísar í „þetta verkefni“, en ekkert verkefni er ` +
        `tengt þessu samtali. Ég get því ekki staðfest að ekkert sé til í flokknum ${domain.is}. ` +
        `Segðu mér hvaða verkefni á við (eða opnaðu það) og ég les skrána. Engu var breytt.`
      );
    }
    return (
      `\n\n⚠️ **Note:** The question refers to "this project", but no project is ` +
      `bound to this conversation, so I cannot confirm that none exist in ${domain.en}. ` +
      `Tell me which project you mean (or open it) and I will read its records. Nothing was changed.`
    );
  }
  if (language === 'is') {
    return (
      `\n\n⚠️ **Athugið:** Ég gat ekki lesið núverandi skrár (${reason}), svo ég get ekki ` +
      `staðfest að ekkert sé til í flokknum ${domain.is}. Biddu mig aftur og ég les þær. Engu var breytt.`
    );
  }
  return (
    `\n\n⚠️ **Note:** I could not read the current records (${reason}), so I cannot confirm ` +
    `that none exist in ${domain.en}. Ask me again and I will read them. Nothing was changed.`
  );
}

/**
 * For a change that was claimed and never made.
 *
 * The scope is the ANSWER, not the request: a question turn — "did you update
 * RFI-031?" — earns exactly the same correction as a command turn, because
 * either way the user is being told something happened that did not.
 *
 * `toolsRan` (3.76.1, adversarial pre-review): the unsupported claim can
 * coexist with tools that really executed — a successful `read_attachment`
 * whose result is in the answer (the mixed read/write turn), or a write tool
 * that ran and was REFUSED by target resolution. "No tool ran" would then be
 * false about the app's own state, and the review's correction-accuracy rule
 * forbids it: the distinction is *no tool ran* vs *no mutation applied*. Both
 * variants keep the `wasApplied()` contract sentence.
 */
export function fabricationNotice(
  language: TurnIntent['language'],
  toolsRan = false,
  family: ClaimWriteFamily = 'register'
): string {
  if (family === 'read_only') {
    // A read-only request must never be answered with an invitation to name a
    // record for editing. The correction still says a claimed change did not
    // happen, but it keeps the analysis intact and explicitly says no record
    // selection is needed.
    return language === 'is'
      ? '\n\n⚠️ **Athugið:** Þessi beiðni var aðeins lesin og engu var breytt. Svarið hér að ofan lýsti aðgerð sem átti sér ekki stað; lesturinn og greiningin hér að ofan standa óbreytt. Ekki þarf að tilgreina færslu. Nothing was changed.'
      : '\n\n⚠️ **Note:** This request was read-only and no record was changed. The answer above described an action that did not happen; the reading and analysis above are unaffected. No row needs to be named. Nothing was changed.';
  }
  if (family === 'artifact') {
    if (language === 'is') {
      return toolsRan
        ? '\n\n⚠️ **Leiðrétting:** Ekkert var framkvæmt — svarið hér að ofan lýsti aðgerð sem átti sér ekki stað. ' +
            'Ekkert skjal var stofnað eða breytt. Biddu mig aftur og ég bý það til. Nothing was changed.'
        : '\n\n⚠️ **Leiðrétting:** Ekkert tól var keyrt og engu var breytt — svarið hér að ofan lýsti aðgerð sem ' +
            'átti sér ekki stað. Ekkert skjal var stofnað eða breytt. Biddu mig aftur og ég bý það til. ' +
            'Nothing was changed.';
    }
    return toolsRan
      ? '\n\n⚠️ **Correction:** No change was applied — the answer above described an action that did not happen. ' +
          'No document was created or changed. Ask me again and I will create it. Nothing was changed.'
      : '\n\n⚠️ **Correction:** No tool ran and nothing was changed — the answer above described an action that did ' +
          'not happen. No document was created or changed. Ask me again and I will create it. Nothing was changed.';
  }
  if (language === 'is') {
    return toolsRan
      ? '\n\n⚠️ **Leiðrétting:** Ekkert var framkvæmt — svarið hér að ofan ' +
          'lýsti aðgerð sem átti sér ekki stað. Skráin stendur óbreytt. ' +
          'Segðu mér hvaða færslu á að breyta (eða gefðu mér auðkennið) og ég geri það í alvöru. ' +
          'Nothing was changed.'
      : '\n\n⚠️ **Leiðrétting:** Ekkert tól var keyrt og engu var breytt — svarið hér að ofan ' +
          'lýsti aðgerð sem átti sér ekki stað. Skráin stendur óbreytt. ' +
          'Segðu mér hvaða færslu á að breyta (eða gefðu mér auðkennið) og ég geri það í alvöru. ' +
          'Nothing was changed.';
  }
  return toolsRan
    ? '\n\n⚠️ **Correction:** No change was applied — the answer above described ' +
        'an action that did not happen. The register is untouched. ' +
        'Tell me which row to change (or give me its id) and I will actually do it. ' +
        'Nothing was changed.'
    : '\n\n⚠️ **Correction:** No tool ran and nothing was changed — the answer above described ' +
        'an action that did not happen. The register is untouched. ' +
        'Tell me which row to change (or give me its id) and I will actually do it. ' +
        'Nothing was changed.';
}

/**
 * For a claim of the WRONG change, when a real one did happen.
 *
 * "No tool ran and nothing was changed" would itself be false here: Atlas edited
 * the document and then said it had published it. What the user has to know is
 * narrower and more useful — something was changed, but not the thing they were
 * told about — so this notice deliberately does NOT carry the `wasApplied()`
 * "Nothing was changed." sentence, because something was.
 */
export function mismatchedClaimNotice(language: TurnIntent['language']): string {
  if (language === 'is') {
    return (
      '\n\n⚠️ **Leiðrétting:** Svarið hér að ofan lýsti aðgerð sem var EKKI framkvæmd. ' +
      'Eitthvað var vistað í þessari beiðni, en ekki það sem svarið sagði. ' +
      'Athugaðu skrána sjálf(ur) og segðu mér hvaða aðgerð þú vilt í raun.'
    );
  }
  return (
    '\n\n⚠️ **Correction:** The answer above described an action that was NOT performed. ' +
    'Something was written in this turn, but not the change the answer reported. ' +
    'Check the record and tell me which action you actually want.'
  );
}

/**
 * For a claim about an attachment READ that the extraction state cannot support.
 *
 * Deliberately does NOT carry the write notices' wording. "No tool ran and
 * nothing was changed" would both be false here in the ordinary case — a read
 * tool DID run, and an unrelated write may have applied in the same turn — and
 * the correction owes the user the truth about the document rather than about
 * the write path. So: no "no tool ran", no "nothing was changed", just what the
 * app knows about what was actually read.
 */
export function readStatusNotice(language: TurnIntent['language'], kind: 'partial' | 'unread'): string {
  if (language === 'is') {
    return kind === 'partial'
      ? '\n\n⚠️ **Athugið:** Viðhengið var aðeins lesið að hluta — efni sem ekki tókst að lesa er ekki í svarinu hér að ofan. ' +
          'Treystu ekki fullyrðingum um þann hluta skjalsins; biddu mig að lesa ákveðnar síður eða skoðaðu skjalið sjálf(ur).'
      : '\n\n⚠️ **Athugið:** Ekkert viðhengi var lesið í þessari beiðni — svarið hér að ofan byggir ekki á skjali sem var opnað. ' +
          'Biddu mig að lesa viðhengið og ég geri það.';
  }
  return kind === 'partial'
    ? '\n\n⚠️ **Note:** The attachment was only PARTIALLY read — material that could not be extracted is not in the answer above. ' +
        'Do not rely on claims about the parts that were not read; ask me to read specific pages, or open the file yourself.'
    : '\n\n⚠️ **Note:** No attachment was read in this request — the answer above is not based on an opened document. ' +
        'Ask me to read the attachment and I will.';
}

/**
 * For a "yes" to "did it happen?" that nothing in the record supports.
 *
 * Deliberately not the fabrication wording: when the user asks "Was the
 * document published?" the thing may have happened OUTSIDE this conversation
 * (published from the workspace by hand). What is certain is only that Atlas has
 * no record of it, so that is what the notice says — and it still leaves the
 * user unable to rely on the "yes".
 */
export function unsupportedAffirmationNotice(language: TurnIntent['language']): string {
  if (language === 'is') {
    return (
      '\n\n⚠️ **Leiðrétting:** Svarið hér að ofan staðfesti aðgerð sem ekkert í skránni styður — engin slík ' +
      'breyting var gerð í þessu samtali. Treystu ekki þessu „já“; athugaðu skrána eða skjalið sjálft. ' +
      'Nothing was changed.'
    );
  }
  return (
    '\n\n⚠️ **Correction:** The answer above confirmed an action that nothing in the record supports — no ' +
    'such change was made in this conversation. Do not rely on that "yes"; check the register or document ' +
    'itself. Nothing was changed.'
  );
}

/** Re-exported so callers and tests share the one taxonomy. */
export type { ClaimAction, ClaimFamily, DetectedClaim };
