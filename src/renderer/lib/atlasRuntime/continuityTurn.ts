/**
 * THE CONTINUITY TURN — what does this message mean against the structured
 * workflow state?
 *
 * Stage 3 (Atlas Runtime). `workflowContinuity.ts` owns the model and the
 * deterministic resolvers; this module decides what the APPLICATION should DO
 * with the user's message before inference:
 *
 *   none      no continuity reference — the normal turn runs unchanged;
 *   resume    "continue where we left off" → a deterministic summary of state;
 *   clear     "cancel that proposal / start over" → clear WORKING continuity;
 *   show      "show me the second one" → render, ZERO writes;
 *   revise    "actually only the first two" → change the pending selection;
 *   dismiss   "forget the second item" → mark a proposal item dismissed;
 *   apply     "create the first two / create them" → apply the resolved subset;
 *   referent  "add that analysis to this Work Product" → hand the model the
 *             grounded referent (content + id) and run the normal turn.
 *
 * Pure: no IPC, no store, no model. The controller executes the decision.
 *
 * SAFETY. This module decides DESIRE, never authority. An `apply` still goes
 * through `toolExecutor.execute('apply_workflow_proposals')`, the write
 * envelope, project scope, lifecycle and every Stage-1/Stage-2 rule. A `clear`
 * or `dismiss` touches ONLY continuity — never a canonical row. `noWrite` (Stage
 * 1) always wins: a fence never becomes an apply.
 */

import { hasWord, parseSubsetSpec, resolveSelectionForSet, defaultSelectionForSet, openProposalItems, type ProposalSet, type ReferentKind, type SubsetSpec, type WorkflowContinuityState } from './workflowContinuity';
import { resolveProposalSet, resolveReferent } from './workflowContinuity';
import type { TurnIntent } from './intent';
import { parseTaskBatchRequest } from './taskBatchRequest';

export type ContinuityMode =
  | 'none'
  | 'resume'
  | 'clear'
  | 'show'
  | 'revise'
  | 'apply'
  | 'dismiss'
  | 'referent';

export interface ContinuityTurnDecision {
  mode: ContinuityMode;
  setId?: string;
  /** The exact proposal items the app resolved (0-based order preserved). */
  itemIds?: string[];
  indices?: number[];
  referentId?: string;
  referentKind?: ReferentKind;
  /** A deterministic reply the app can return without the model, when it has one. */
  message?: string;
  /** Extra instruction appended to the live-context tail (referent/none modes). */
  instruction: string;
}

const NONE: ContinuityTurnDecision = { mode: 'none', instruction: '' };

function safeWord(text: string, words: string[]): boolean {
  try {
    return hasWord(text, words);
  } catch {
    return false;
  }
}

/** "continue where we left off" / "höldum áfram þar sem frá var horfið". */
export function isResumeCue(message: string): boolean {
  const t = (message ?? '').trim();
  if (/continue\s+where|where\s+we\s+(left|stopped)|pick\s+up\s+where|continue\s+from\s+where/i.test(t)) return true;
  if (/hvar\s+vorum\s+vi|þar\s+sem\s+frá\s+var|haldum\s+áfram|haltu\s+áfram/i.test(t)) return true;
  // A bare "continue" / "áfram" is a resume cue only when the message is
  // essentially just that word — otherwise it is too weak to claim.
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length <= 3 && safeWord(t, ['continue', 'áfram', 'afram'])) return true;
  return false;
}

/** "cancel that proposal / forget those drafts / start over / clear the workflow". */
export function isClearCue(message: string): boolean {
  const t = message ?? '';
  if (/start\s+over|clear\s+(the\s+)?(current\s+)?(workflow|proposal|draft)|forget\s+(the\s+)?(proposal|draft|workflow)|cancel\s+(that|the)\s+(proposal|workflow|draft)/i.test(t)) {
    return true;
  }
  if (/byrja\w*\s+upp\s+á\s+nýtt|hreinsa\w*|hætta\s+við\s+(tillög|vinnuflæ|drög)|gleymd\w*\s+(tillög|drög|vinnuflæ)/i.test(t)) {
    return true;
  }
  return false;
}

/**
 * "Ekki framkvæma neitt ennþá" / "do not apply the changes" / "wait".
 *
 * This MUST be checked before an apply. The approval cue accepts a verb
 * (`framkvæma`, apply, execute…) plus a change noun (`breytingarnar`, changes…),
 * and a denial contains BOTH — observed live 2026-11-09: the denial turn applied
 * the reviewed update. A negated or deferred instruction is never an approval.
 */
export function isDenialCue(message: string): boolean {
  const t = message ?? '';
  const negation = /(?<!\p{L})(ekki|do\s+not|don['’]t|dont|never|engu\s+sinni|ekki\s+ennþá|biddu|bíð|wait)(?!\p{L})/iu.exec(t);
  if (!negation) return false;
  // Proximity matters. A word in the ANNOTATION TEXT ("ATH: Staðfesting …") or
  // in an earlier sentence is not governed by this negation; the old whole-
  // message scan read "Ekki breyta upprunalega skjalinu" as a denial because the
  // quoted annotation contained "Staðfesting". Only the clause around the
  // negation can be a denial.
  const start = Math.max(0, (negation.index ?? 0) - 40);
  const window = t.slice(start, (negation.index ?? 0) + 140);
  // An EXECUTION / APPROVAL prohibition is always a denial ("ekki framkvæma
  // breytingarnar", "do not apply it").
  const applyVerb =
    /(?<!\p{L})(framkvæm\p{L}*|framkvaem\p{L}*|apply\p{L}*|execute\p{L}*|samþykk\p{L}*|stadfest\p{L}*|staðfest\p{L}*)(?!\p{L})/iu;
  if (applyVerb.test(window)) return true;
  // 2026-11-10 — a prohibition on changing the ORIGINAL/SOURCE file is a
  // PRESERVATION constraint, not a refusal of the requested operation. "Merktu
  // teikninguna ... Ekki breyta upprunalega skjalinu" asks for an annotated
  // COPY; the old rule read the trailing clause as a blanket denial and
  // suppressed the whole turn (live DeepSeek, twice). A change prohibition is a
  // denial only when it does not protect the original/source.
  const changeVerb =
    /(?<!\p{L})(breyt\p{L}*|change\p{L}*|update\p{L}*)(?!\p{L})/iu;
  if (!changeVerb.test(window)) return false;
  if (/(?:upprunaleg|original|source|frumeintak)/iu.test(window)) return false;
  return true;
}

/** "forget the second item" — only when it clearly refers to proposal/draft state. */
export function isDismissCue(message: string): boolean {
  const t = message ?? '';
  const verb = /forget|remove|drop|discard|delete|fjarlæg|eyddu|eyða|fjarlægðu/i.test(t);
  if (!verb) return false;
  const proposalNoun = /proposal|draft|suggestion|tillög|drög|tillögu|atriði\s+úr/i.test(t);
  return proposalNoun;
}

/** What referent does "that …" name? Only NOUN forms — never the analyze verb. */
export function detectReferentKind(message: string): ReferentKind | undefined {
  const t = message ?? '';
  if (safeWord(t, ['analysis', 'greining', 'greiningu', 'greiningin', 'greiningar', 'greiningunni', 'greininguna'])) return 'analysis';
  if (safeWord(t, ['findings', 'niðurstöður', 'niðurstöðum', 'niðurstöðurnar', 'niðurstöðunum', 'niðurstöður úr'])) return 'findings';
  if (safeWord(t, ['comparison', 'samanburður', 'samanburð', 'samanburðinn', 'samanburðinum'])) return 'comparison';
  if (safeWord(t, ['draft', 'drög', 'drögum', 'drögin', 'drögunum'])) return 'draft';
  return undefined;
}

/** Does the message refer to a prior proposal SET? */
export function referencesProposalSet(message: string, intent: TurnIntent, hasSpec: boolean): boolean {
  if (hasSpec) return true;
  const t = message ?? '';
  if (safeWord(t, ['those', 'them', 'these', 'the ones', 'suggested', 'proposed', 'you listed', 'the list'])) return true;
  if (/the\s+(rfis?|risks?|tasks?|items?|proposals?|suggestions?|change\s+orders?|submittals?|deliverables?)/i.test(t)) return true;
  if (safeWord(t, ['tillögurnar', 'tillögum', 'sem þú lagðir til', 'sem þú stakk upp', 'atriðin', 'þau', 'þær', 'þeir'])) return true;
  if (/rf[ií]?[- ]?in\s+sem|skráðu\s+þau|stofnaðu\s+þau/i.test(t)) return true;
  // "Já, búðu þau til." — the object sits BETWEEN the verb and `til`, so the
  // contiguous `búa til` cue never matched and a natural Icelandic approval
  // resolved to nothing.
  if (/(?<!\p{L})búðu\s+(?:þau|þær|þá|þetta|þessa|þessar|allt)\s+til(?!\p{L})/iu.test(t)) {
    return true;
  }
  // A write verb plus a proposal noun is enough even without a pronoun.
  if ((intent.verb === 'write' || intent.verb === 'analyze') && safeWord(t, ['tillögur', 'proposals', 'suggestions'])) return true;
  // A natural approval of the pending CHANGES: "Já, framkvæmdu breytingarnar
  // sem eru staðfestar." Reported live 2026-11-09 — the message named neither
  // "tillögur" nor a pronoun, so the apply resolved to nothing and the model
  // re-read the documents instead of applying the reviewed plan.
  if (
    /(?<!\p{L})(framkvæm\p{L}*|framkvaem\p{L}*|samþykk\p{L}*|stadfest\p{L}*|staðfest\p{L}*|apply|execute|approve|confirm)(?!\p{L})/iu.test(t) &&
    /(?<!\p{L})(breyting\p{L}*|tillög\p{L}*|uppfærsl\p{L}*|changes?|updates?|proposals?)(?!\p{L})/iu.test(t)
  ) {
    return true;
  }
  return false;
}

function itemIdsFor(set: ProposalSet, indices: number[]): string[] {
  return indices
    .map((i) => set.items[i]?.itemId)
    .filter((id): id is string => typeof id === 'string');
}

function renderProposalList(set: ProposalSet, indices: number[]): string {
  const picked = indices
    .map((i) => ({ item: set.items[i], n: i + 1 }))
    .filter(({ item }) => !!item);
  const lines = picked.map(({ item, n }) => `${n}. ${item!.title} [${item!.itemId}]${item!.state === 'applied' ? ' — already created' : ''}`);
  return [
    `Proposal set ${set.setId} — ${set.items.length} proposed ${set.kind}.`,
    ...lines,
  ].join('\n');
}

/**
 * Decide the continuity turn. `state` is the conversation's workflow state
 * (already project-scoped by the caller or here).
 */
export function decideContinuityTurn(input: {
  message: string;
  intent: TurnIntent;
  state: WorkflowContinuityState | null;
  activeProjectId?: string;
}): ContinuityTurnDecision {
  const { message, intent, state } = input;
  if (!state) return NONE;

  // A NEW, concrete task batch is a request of its own, not an approval of a
  // pending proposal. Without this, "Create these three project tasks: …" sent
  // while an older task plan was pending APPLIED the old plan and never reached
  // the model — the exact hijack a live batch request must not suffer. A bare
  // approval ("create them", "create the first two") has no concrete items and
  // is unaffected.
  if (parseTaskBatchRequest(message).isBatch) return NONE;

  // A NEW PROPOSAL request is also a turn of its own. Found in native
  // acceptance 2026-11-07: "Review these requirements and prepare a project task
  // plan. Show me the plan first; do not create anything." was answered with an
  // older, exhausted set ("Proposal set P1 — 8 proposed task … already created")
  // because the generic `show` cue matched. The new plan never reached the model.
  // An approval ("Create them.", "Create the first two.") is not a proposal
  // request, so it is unaffected.
  if (intent.proposal === true) return NONE;

  // Stage 1 wins: an explicit no-write fence is never turned into an apply.
  const noWrite = intent.noWrite === true;

  const setResolution = resolveProposalSet(state, input.activeProjectId);
  const hasSet = setResolution.status === 'resolved';
  const set = hasSet ? setResolution.set : undefined;
  const count = set?.items.length ?? 0;
  const spec: SubsetSpec | null = count > 0 ? parseSubsetSpec(message, count) : null;

  // ── clear / resume (state-level; independent of a proposal set) ────────────
  if (isClearCue(message)) {
    return { mode: 'clear', instruction: '' };
  }
  if (isResumeCue(message) && !referencesProposalSet(message, intent, !!spec)) {
    return { mode: 'resume', instruction: '' };
  }

  // A denial/deferral is checked BEFORE apply. It contains both an apply verb
  // and a change noun ("ekki framkvæma breytingarnar"), so the approval cue
  // would otherwise apply the very change the user refused.
  if (isDenialCue(message)) {
    return {
      mode: 'none',
      instruction:
        'The user declined or deferred the pending work. Do NOT write, create, update or apply anything this turn. ' +
        'Acknowledge briefly that nothing was changed and that the review remains available.',
    };
  }

  // ── referent reference ("that analysis") ───────────────────────────────────
  const referentKind = detectReferentKind(message);
  const referentResolution = referentKind
    ? resolveReferent(state, { kind: referentKind, activeProjectId: input.activeProjectId })
    : { status: 'not_found' as const };
  // A proposal set is the priority when the message clearly concerns proposals.
  const proposalCue = referencesProposalSet(message, intent, !!spec);
  const applyVerb =
    intent.verb === 'write' ||
    safeWord(message, [
      'create',
      'apply',
      'execute',
      'stofna',
      'búa til',
      'buid til',
      'skráðu',
      'skradu',
      'framkvæmdu',
      'framkvæma',
      'framkvaemdu',
      'framkvaema',
      'samþykktu',
      'samþykkja',
      'staðfestu',
      'staðfesta',
    ]) ||
    /(?<!\p{L})búðu\s+(?:\p{L}+\s+){0,2}?til(?!\p{L})/iu.test(message);
  const showOnly =
    safeWord(message, ['show', 'list', 'display', 'again', 'sýndu', 'sýna', 'listaðu']) ||
    /hvað\s+(eigum|er)\s+(við\s+)?(eftir|óklað)/i.test(message);

  if (referentResolution.status === 'resolved') {
    const ref = referentResolution.referent;
    // "Add that analysis to this Work Product" — hand the model the grounded
    // referent, but only when the message is not really about the proposals.
    if (!proposalCue || !set) {
      const instruction =
        `## Resolved prior result\n` +
        `The user's "that ${referentKind}" is application result ${ref.referentId} [id:${ref.referentId}]` +
        ` (kind ${ref.kind}).\n` +
        (ref.summary ? `Summary: ${ref.summary}\n` : '') +
        (ref.sourceIds?.length ? `Sources: ${ref.sourceIds.slice(0, 10).join(', ')}\n` : '') +
        `Use THIS result as the content the user means. Do not invent a different analysis. ` +
        `This is context, not permission: any write still resolves and gates normally.`;
      return { mode: 'referent', referentId: ref.referentId, referentKind: ref.kind, instruction };
    }
  } else if (referentResolution.status === 'stale' && !proposalCue) {
    const ref = referentResolution.referent;
    return {
      mode: 'none',
      instruction:
        `## Prior result is stale\nResult ${ref.referentId} (${ref.kind}) is stale (${ref.staleReason ?? 'unknown'}). ` +
        `Tell the user it can no longer be used as-is and what changed; do not invent its content.`,
    };
  } else if (referentResolution.status === 'ambiguous' && !proposalCue) {
    const candidates = referentResolution.candidates
      .map((r) => `${r.referentId} (${r.kind}${r.summary ? `: ${r.summary.slice(0, 60)}` : ''})`)
      .join('; ');
    return {
      mode: 'none',
      instruction:
        `## Ambiguous prior result\nThe user referred to a prior result but more than one matches: ${candidates}. ` +
        `Ask which one; do not pick one for them.`,
    };
  }

  if (!set) return { mode: 'none', instruction: '' };

  // ── proposal-set turn ──────────────────────────────────────────────────────
  const selectionSpec = spec;
  const resolvedFromSpec = selectionSpec
    ? resolveSelectionForSet(selectionSpec, set)
    : ({ status: 'resolved', indices: defaultSelectionForSet(set) } as const);

  if (resolvedFromSpec.status === 'ambiguous') {
    return { mode: 'none', instruction: `## Ambiguous selection\n${resolvedFromSpec.message}` };
  }
  const indices = resolvedFromSpec.indices;
  const itemIds = itemIdsFor(set, indices);

  // Dismiss only when it is clearly proposal state and names what to remove.
  if (isDismissCue(message) && selectionSpec) {
    return { mode: 'dismiss', setId: set.setId, itemIds, indices, instruction: '' };
  }

  // Read-only display (a show never writes) — "show me the second one".
  //
  // A show must ALSO concern the proposal set. Found live 2026-11-07: after a
  // task plan was applied, "Vistaðu kostnaðaráætlunina … úr list_cost_estimates"
  // (save a cost estimate to the Notebook) was answered with "Proposal set P2 —
  // 11 proposed task. No changes were made." because the generic `list` cue
  // matched `list_cost_estimates` and the show branch never asked whether the
  // user was talking about proposals. The unrelated write never reached the
  // model, so the cost estimate was not saved.
  if (showOnly && proposalCue) {
    return { mode: 'show', setId: set.setId, itemIds, indices, instruction: '', message: renderProposalList(set, indices) };
  }

  // Stage 1 fence: acknowledge the proposals, make no write.
  if (noWrite) {
    return {
      mode: 'none',
      instruction:
        `## Active proposal set\nProposal set ${set.setId} — ${set.items.length} proposed ${set.kind}. ` +
        `The user asked for NO writes; acknowledge and list them, do not create anything.`,
    };
  }

  // A correction that names a subset but issues no write verb is a REVISION of
  // the pending selection ("actually only the first two"), not an apply.
  //
  // An APPLY must concern the proposal set. A write verb alone is NOT enough:
  // found live 2026-11-06, after a task plan was applied, "Skráðu áhættu …"
  // (register a risk) was swallowed by the exhausted set — "There is nothing
  // left to create in that proposal set" — and never reached the model. A bare
  // approval ("Búðu þau til", "create them", "create the first two") still has
  // a proposal cue, so it applies exactly as before.
  if (applyVerb && proposalCue) {
    const open = openProposalItems(set);
    const applicable = indices.filter((i) => set.items[i] && set.items[i].state !== 'dismissed');
    if (applicable.length === 0) {
      return {
        mode: 'show',
        setId: set.setId,
        indices,
        instruction: '',
        message: open.length === 0 ? 'There is nothing left to create in that proposal set.' : undefined,
      };
    }
    return {
      mode: 'apply',
      setId: set.setId,
      itemIds: itemIdsFor(set, applicable),
      indices: applicable,
      instruction: '',
      message: renderProposalList(set, applicable),
    };
  }

  if (selectionSpec) {
    return { mode: 'revise', setId: set.setId, itemIds, indices, instruction: '' };
  }

  return { mode: 'none', instruction: '' };
}
