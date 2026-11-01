/**
 * ONE ATLAS Increment 1D — the deterministic meeting-task review route.
 *
 * The user asks Atlas to look at a meeting's minutes and show the tasks it
 * proposes. That request is not ambiguous to the APPLICATION: it names a meeting
 * register ("fundargerð", "meeting minutes") and asks for task proposals
 * ("verkþáttatillögur", "proposed tasks"). A regular expression can establish
 * that much, so the model is never asked to choose a tool, invent a project id,
 * or fabricate a meeting id for it.
 *
 * **This module EXECUTES NOTHING.** It only decides whether the turn is one of
 * these shapes. The controller owns the project/meeting resolution (the existing
 * `resolveMinutesTarget`), the handoff response and persistence. No extraction,
 * no proposal, no task write and no provider call happens on this route.
 *
 * ## Deliberately narrow
 *
 * It must not hijack, and the tests pin each of these:
 *   • an EDIT of the minutes ("bættu við lið í fundargerðina") — a write turn;
 *   • an ordinary question about a meeting ("hvað var ákveðið á fundinum?");
 *   • a document/work-product request;
 *   • an unrelated task-creation command ("búðu til verkþátt");
 *   • a turn that names a specific register row (RFI-004);
 *   • pasted document content (the controller passes the operator's INSTRUCTION
 *     half only, and an inline document refuses the route);
 *   • a project the app could not resolve securely. With no named project, only
 *     a DEICTIC meeting reference ("fundargerðin", "the latest meeting") bound
 *     to the project the surface has open may be used — never a silent
 *     cross-project guess.
 *
 * Bilingual by construction; `\p{L}` boundaries throughout, never `\b` (which is
 * ASCII-only and never fires after ð/á/ö).
 */

import type { TurnIntent } from './intent';
import type { ProjectScopeState } from './entityPreflight';
import { explicitToolNames } from './projectOverviewRoute';

export interface MeetingTaskRouteInput {
  /**
   * The operator's own INSTRUCTION half. Never a document body, never model
   * prose, never the concatenated prompt.
   */
  message: string;
  /** The turn's classified intent (see `classifyTurn`). */
  intent: TurnIntent;
  /** The project the app resolved from the operator's message, if any. */
  projectScope: ProjectScopeState;
  /** The project the surface has open, if any. */
  activeProjectId?: string;
  /** The turn carries attached/pasted document material. */
  hasInlineDocument?: boolean;
}

export interface MeetingTaskRoute {
  matched: boolean;
  /** Always names the deciding signal or the refusing gate. */
  reason: string;
  /**
   * Where the resolved project came from, when matched. `named` is a project the
   * app resolved from the operator's message; `active` is the open project, used
   * only with an explicit deictic meeting reference.
   */
  projectBasis?: 'named' | 'active';
}

const NOT_ROUTED: MeetingTaskRoute = {
  matched: false,
  reason: 'not a meeting task-proposal review request',
};

/** A meeting/minutes noun — singular, plural, or the Icelandic inflections. */
const MEETING_NOUN =
  /(?<!\p{L})fundarger\p{L}*|(?<!\p{L})fund(?:ur|inn|inum|i|ir|um|ar|a|sins|anna|unum)(?!\p{L})|\bmeeting\s+minutes?\b|\bmeetings?\b/iu;

/**
 * An explicit request for TASK PROPOSALS from a meeting. This is the strongest
 * signal and does not need a nearby verb.
 */
const TASK_PROPOSAL_NOUN =
  /\btask\s+proposals?\b|\bproposed\s+tasks?\b|\bpossible\s+tasks?\b|\bsuggested\s+tasks?\b|\btask\s+suggestions?\b|\b(?:tasks?|actions?)\s+(?:from|in)\s+(?:the\s+|this\s+|that\s+)?(?:meeting|minutes)\b|(?<!\p{L})verkþ(?:á|æ)ttatillög\p{L}*|(?<!\p{L})tillög\p{L}*\s+(?:að\s+)?verkþ(?:á|æ)tt\p{L}*|(?<!\p{L})verkþ(?:á|æ)tt\p{L}*\s+(?:úr|í)\s+fundarger\p{L}*|(?<!\p{L})verkefni\s+(?:úr|í)\s+fundarger\p{L}*/iu;

/** A task word (Icelandic `verkefni` doubles as "project"; the meeting noun is
 *  required alongside it, which is what disambiguates the sentence). */
const TASK_WORD =
  /\btasks?\b|(?<!\p{L})verkþ(?:á|æ)tt\p{L}*|(?<!\p{L})verkefn\p{L}*/iu;

/** A review / find / show verb. "Create" is deliberately absent. */
const REVIEW_VERB =
  /\b(?:review|show|find|list|extract|identify|suggest|analyse|analyze)\b|(?<!\p{L})(?:farðu|farið|fara|finndu|finnið|findu|sýndu|sýnið|greindu|greinið|yfirfar\p{L}*)(?!\p{L})/iu;

/**
 * An explicit edit of the minutes. `classifyTurn` already marks a write turn,
 * but a compound sentence ("show the proposals and add a line to the minutes")
 * must not be routed either — this route answers only the READ half.
 */
const MEETING_EDIT =
  /(?<!\p{L})(?:bættu|bæta|settu|setja|breyttu|breyta|uppfærðu|uppfæra|lagaðu|laga|eyddu|eyða|fjarlægðu|fjarlægja|skráðu|skrá)(?!\p{L})[^.!?\n]{0,80}(?:fundarger\p{L}*|fundarlið\p{L}*|fundinum|meeting\s+minutes?)|(?<!\p{L})(?:fundarger\p{L}*|fundarlið\p{L}*)[^.!?\n]{0,60}(?:bættu|bæta|settu|setja|breyttu|breyta|uppfærðu|uppfæra|lagaðu|laga|eyddu|eyða|fjarlægðu|fjarlægja)(?!\p{L})|\b(?:add|append|update|edit|correct|change|remove|delete)\b[^.!?\n]{0,80}\b(?:meeting\s+minutes?|minutes|agenda|meeting)\b/iu;

/** An ordinary question about what a meeting discussed — not a task review. */
const MEETING_DECISION_QUESTION =
  /(?<!\p{L})hvað\s+(?:var\s+)?(?:ákveðið|rætt|samið|komið\s+út\s+úr)(?!\p{L})|(?<!\p{L})(?:hverjar\s+voru|hvaða\s+ákvarðanir)(?!\p{L})|\bwhat\s+was\s+(?:decided|discussed|agreed)\b|\bwhat\s+did\s+(?:we|they)\s+(?:decide|agree)\b/iu;

/** A document/work-product request is never this route. */
const DOCUMENT_AUTHORING =
  /\b(?:write|create|draft|make|generate|produce|compose)\b[^.!?\n]{0,100}\b(?:report|document|memo|deck|presentation|minutes\s+document|written\s+(?:briefing|report)|work\s+product|artifact)\b|(?<!\p{L})(?:skrifa\p{L}*|búðu|bua?ðu|gerðu|framleiddu|smiðaðu|útbúðu)(?!\p{L})[^.!?\n]{0,100}(?:skýrsl\p{L}*|skjal\p{L}*|greinargerð\p{L}*|ritgerð\p{L}*|vinnuskjal\p{L}*|afurð)(?!\p{L})/iu;

/**
 * A deictic meeting reference. Only these may bind the review to the project the
 * surface has open; a bare "review meeting minutes" in a portfolio chat has no
 * project and is left to the ordinary path.
 */
const MEETING_DEICTIC =
  /(?<!\p{L})(?:fundargerðin|fundargerðina|fundargerðinni|fundurinn|fundinum|þessi\s+fundur|þessum\s+fundi|síðasta\s+fundargerð|síðustu\s+fundargerð|nýjasta\s+fundargerð|nýjustu\s+fundargerð)(?!\p{L})|\b(?:the|this|that|our)\s+(?:meeting|minutes)\b|\b(?:the|this)\s+latest\s+meeting\b|\bthe\s+last\s+meeting\b/iu;

export function classifyMeetingTaskReviewRequest(
  input: MeetingTaskRouteInput
): MeetingTaskRoute {
  const message = String(input.message ?? '').trim();
  if (!message) return NOT_ROUTED;

  if (!MEETING_NOUN.test(message)) return NOT_ROUTED;

  const explicitProposal = TASK_PROPOSAL_NOUN.test(message);
  const taskWork = TASK_WORD.test(message) && REVIEW_VERB.test(message);
  if (!explicitProposal && !taskWork) {
    return { matched: false, reason: 'the message does not ask for task proposals from a meeting' };
  }

  // An explicit request for a NAMED tool is never overridden by a classifier.
  const namedTools = explicitToolNames(message);
  if (namedTools.length > 0) {
    return {
      matched: false,
      reason: `the message explicitly asks for the ${namedTools[0]} tool`,
    };
  }

  if (input.intent.verb === 'write') {
    return { matched: false, reason: 'a write turn is not a meeting task review' };
  }
  if (MEETING_EDIT.test(message)) {
    return { matched: false, reason: 'the request edits the meeting minutes, it does not review them' };
  }
  if (!explicitProposal && MEETING_DECISION_QUESTION.test(message)) {
    return {
      matched: false,
      reason: 'the message asks what was decided, not for task proposals',
    };
  }
  if (DOCUMENT_AUTHORING.test(message)) {
    return { matched: false, reason: 'the request asks for a document/work product' };
  }
  if (input.hasInlineDocument) {
    return { matched: false, reason: 'a document turn is not a meeting task review' };
  }
  if (input.intent.references.length > 0) {
    return {
      matched: false,
      reason: `the message names a specific row (${input.intent.references.join(', ')})`,
    };
  }

  if (input.projectScope?.kind === 'ambiguous') {
    return {
      matched: false,
      reason: 'the project reference is ambiguous, so no meeting is selected',
    };
  }
  if (input.projectScope?.kind === 'explicit_unresolved') {
    return {
      matched: false,
      reason: 'the named project did not resolve, so no meeting is selected',
    };
  }
  if (input.projectScope?.kind === 'trusted') {
    return {
      matched: true,
      reason: 'the message asks for task proposals from a named project’s meeting',
      projectBasis: 'named',
    };
  }
  if (String(input.activeProjectId ?? '').trim() && MEETING_DEICTIC.test(message)) {
    return {
      matched: true,
      reason: 'the message asks for task proposals from a meeting on the open project',
      projectBasis: 'active',
    };
  }
  return {
    matched: false,
    reason: 'a meeting task review needs a securely resolved project',
  };
}
