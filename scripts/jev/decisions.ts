/**
 * Jev qualification — the decision registry.
 *
 * Every bounded question the benchmark asks is defined HERE, once, with its
 * purpose, its primitive, its options, its threshold, its escalation and its
 * fallback. A question asked inline somewhere else is a question nobody can
 * review, and the number of places that hand a model a free-form decision is
 * exactly the number that drift.
 *
 * If Jev is adopted, this file becomes the production registry (`atlasRuntime`
 * territory); if it is rejected, it stays an experiment and nothing imports it.
 * Either way the contract is the same: Jev answers with one of the SUPPLIED
 * options, never with an id it invented, and never with authority — a decision
 * feeds deterministic validation, a durable proposal, a human approval.
 */

import type { EntityCandidate } from '../../src/renderer/lib/communications/entityCandidates';
import type { BenchProject } from './context';

export type DecisionName =
  | 'communication.project_relevance'
  | 'communication.project_association'
  | 'communication.entity_narrowing'
  | 'communication.rfi_answer_screen'
  | 'communication.date_firmness'
  | 'communication.needs_gemini';

export interface ChoiceQuestion {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string>;
}

export interface NoulQuestion {
  type: 'noul';
  instructions: string;
  criteria?: { true: string; false: string };
}

export type Question = ChoiceQuestion | NoulQuestion;

export interface DecisionDefinition {
  name: DecisionName;
  purpose: string;
  primitive: 'choice' | 'noul';
  /**
   * The accepted answer: this is the option that may act, and everything below
   * the threshold is escalated rather than trusted.
   */
  accept: string;
  /** Values the model may return; for context-dependent Choices this is the fixed vocabulary. */
  options: string[];
  /** Policy start points. Prose until the benchmark fills them with measured numbers. */
  threshold: string;
  escalation: string;
  fallback: string;
}

/** The options a project-association answer may take, beyond the project ids themselves. */
export const ASSOCIATION_FALLBACKS = ['unresolved', 'none', 'ambiguous'] as const;

export const ASSOCIATION_RULES = [
  'Use ONLY the candidate projects supplied below and the communication itself.',
  'Choose a project when the communication itself supports it: its project number, its full project name, a register reference that exists on that project, or a thread already linked to that project.',
  'Choose "ambiguous" when two or more candidate projects are equally supported by the communication and nothing in it decides between them.',
  'Choose "unresolved" when the communication may concern project work but nothing in it identifies which project.',
  'Choose "none" when the communication is not about project work at all (a newsletter, a personal message, an unrelated invoice).',
  'Never invent a project, never pick the most similar name, and never let topic similarity alone overcome a named different project.',
].join('\n');

export function associationQuestion(
  candidateProjects: BenchProject[],
  extraContext: string,
): ChoiceQuestion {
  const criteria: Record<string, string> = {};
  for (const p of candidateProjects) {
    criteria[p.id] = `${p.name} (project no. ${p.projectNr})`;
  }
  criteria.unresolved =
    'Project work, but the communication does not identify which project';
  criteria.none = 'Not project work at all';
  criteria.ambiguous =
    'Two or more candidate projects are equally supported and the communication does not choose between them';
  return {
    type: 'choice',
    instructions: `Which project is this communication about?\n\n${ASSOCIATION_RULES}${extraContext ? `\n\n${extraContext}` : ''}`,
    criteria,
  };
}

export function entityNarrowingQuestion(
  candidates: EntityCandidate[],
  subjectContext: string,
): ChoiceQuestion {
  const criteria: Record<string, string> = {};
  for (const c of candidates) {
    criteria[c.id] =
      `${c.entityType.toUpperCase()}: ${c.label}` +
      (c.status ? ` [${c.status}]` : '') +
      (c.detail ? ` — ${c.detail}` : '');
  }
  criteria.none = 'The communication refers to no row in this list';
  criteria.ambiguous = 'The communication could refer to two or more rows in this list equally';
  return {
    type: 'choice',
    instructions:
      `Which row of this project's registers does the communication refer to? ${subjectContext}\n\n` +
      'Choose a row ONLY when the communication itself points at it — by reference number, by its subject, or by an unambiguous description of the same thing. ' +
      'If it points at nothing in the list, answer "none". If two rows fit equally well, answer "ambiguous". ' +
      'Never answer with a row that is not in the list.',
    criteria,
  };
}

export function relevanceQuestion(): NoulQuestion {
  return {
    type: 'noul',
    instructions:
      'Does this communication carry information about the work on at least one of the candidate projects ' +
      '(progress, decisions, dates, requirements, problems, or correspondence about them)?',
    criteria: {
      true: 'It carries project information a PM would want on record',
      false: 'It is personal, administrative or unrelated mail',
    },
  };
}

export function needsGeminiQuestion(): ChoiceQuestion {
  return {
    type: 'choice',
    instructions:
      'Read this communication about one project. What does it require?\n\n' +
      'Answer "analyse" when a careful reading could change something on the project record: a status, a date, a commitment, a risk, a new action, or an answer to an outstanding question. ' +
      'Answer "information_only" when it is worth knowing but implies no change to the record (an acknowledgment, a duplicate, a metadata-only meeting notice). ' +
      'Answer "noise" when it carries nothing about the project.',
    criteria: {
      analyse: 'A careful reading could change a status, date, commitment, risk or action',
      information_only: 'Worth knowing, but no change to the project record follows',
      noise: 'Nothing about the project',
    },
  };
}

export function rfiAnswerQuestion(): ChoiceQuestion {
  return {
    type: 'choice',
    instructions:
      'This communication is about one project, and an outstanding request for information (RFI) is on that project. ' +
      'What does this communication do about it?\n\n' +
      'Answer with exactly one of the options. Base it on what the message actually says, not on what would be convenient.',
    criteria: {
      answer: 'It gives the requested information — substantive, complete enough to record as the answer',
      partial: 'It gives part of the requested information and leaves part open',
      acknowledgment: 'It merely acknowledges receipt; no information',
      request: 'It asks for information rather than giving it',
      tentative: 'It offers something as uncertain or provisional ("we think", "probably")',
      none: 'It says nothing about the request',
    },
  };
}

export function dateFirmnessQuestion(): ChoiceQuestion {
  return {
    type: 'choice',
    instructions:
      'Does this communication commit to a date or timeframe for project work?\n\n' +
      'Judge ONLY how firm the commitment is. Do not compute or compare dates, and do not decide whether the date has passed.',
    criteria: {
      confirmed: 'A date or deadline is stated as settled ("we will send on Thursday")',
      tentative: 'A date or timeframe is suggested, hoped for, or asked about ("we aim for Thursday", "hopefully Thursday", "could we aim for Thursday?")',
      absent: 'No date or timeframe is given at all',
    },
  };
}

export const DECISIONS: Record<DecisionName, DecisionDefinition> = {
  'communication.project_relevance': {
    name: 'communication.project_relevance',
    purpose:
      'Is this communication project evidence at all? Filters personal, administrative and unrelated mail',
    primitive: 'noul',
    accept: 'true',
    options: ['true', 'false'],
    threshold: 'noul >= R, derived from the benchmark corpus (see ATLAS_JEV_DECISION_BENCHMARK.md)',
    escalation: 'below R: keep the row recorded, do not send it into association or analysis',
    fallback: 'on Jev failure: the existing deterministic matcher decides (status quo)',
  },
  'communication.project_association': {
    name: 'communication.project_association',
    purpose:
      'Which project does an UNRESOLVED communication belong to? Only asked when the deterministic engine returned unresolved',
    primitive: 'choice',
    accept: 'one of the supplied project ids',
    options: ['<supplied project ids>', 'unresolved', 'none', 'ambiguous'],
    threshold: 'confidence >= X for a project id, derived from measured precision (wrong-project rate is the binding constraint)',
    escalation: 'below X, or ambiguous/none/unresolved: stay unresolved; a human may be asked',
    fallback: 'on Jev failure: the message stays unresolved (status quo)',
  },
  'communication.entity_narrowing': {
    name: 'communication.entity_narrowing',
    purpose:
      'Which register row does a communication refer to when no exact reference resolves?',
    primitive: 'choice',
    accept: 'one of the supplied candidate ids',
    options: ['<supplied candidate ids>', 'none', 'ambiguous'],
    threshold: 'confidence >= Y, and the id must be one of the supplied candidates',
    escalation: 'below Y or none/ambiguous: information-only, no proposed update',
    fallback: 'on Jev failure: Gemini (which keeps its existing candidate list)',
  },
  'communication.rfi_answer_screen': {
    name: 'communication.rfi_answer_screen',
    purpose:
      'Does a communication answer an outstanding RFI, and how completely? Screens the proposal path',
    primitive: 'choice',
    accept: 'answer',
    options: ['answer', 'partial', 'acknowledgment', 'request', 'tentative', 'none'],
    threshold: 'confidence >= Z for answer/partial; lower values escalate to Gemini',
    escalation: 'acknowledgment/request/none: no RFI proposal is raised',
    fallback: 'on Jev failure: Gemini decides (status quo)',
  },
  'communication.date_firmness': {
    name: 'communication.date_firmness',
    purpose:
      'How firm is a stated date? Prevents a hopeful date from becoming a committed due date',
    primitive: 'choice',
    accept: 'confirmed',
    options: ['confirmed', 'tentative', 'absent'],
    threshold: 'a proposal that moves a date requires confidence >= D and "confirmed"',
    escalation: 'tentative/absent: record as information, never as a date change',
    fallback: 'on Jev failure: the model must not move a date from prose alone (existing behaviour)',
  },
  'communication.needs_gemini': {
    name: 'communication.needs_gemini',
    purpose:
      'Should this TRUSTED communication be sent to the deep analysis model at all?',
    primitive: 'choice',
    accept: 'analyse',
    options: ['analyse', 'information_only', 'noise'],
    threshold: 'confidence >= G for "analyse"; the cost of a wrong "no" is a missed finding, so G is conservative',
    escalation: 'information_only/noise: record the row, skip the cloud call',
    fallback: 'on Jev failure: analyse (the current pipeline behaviour)',
  },
};
