/**
 * ONE ATLAS Increment 1C — the deterministic REVIEW sections.
 *
 * These are APPENDED to the existing roll-up/briefing rendering, never
 * substituted for it: the reader keeps the facts, the counts, the briefing
 * extras, the deterministic priorities, the UNKNOWN section and the SOURCES
 * section exactly as they were. The review adds what the records say about
 * recorded meeting actions, and it keeps the application's own vocabulary:
 *
 *   • a candidate is a CANDIDATE — never "a task is missing";
 *   • an old meeting NEVER means its action is done;
 *   • an unanalysed email subject is never presented as a commitment (the
 *     correspondence section already refuses that);
 *   • attention items are labelled application-computed suggestions.
 */

import { formatDate } from '../dateFormat';
import { MAX_REVIEW_ATTENTION } from './review';
import type { ProjectReview, ReviewActionItem, ReviewActionMatch } from './types';

function matchLine(match: ReviewActionMatch): string {
  const basis: Record<ReviewActionMatch['basis'], string> = {
    stored_reference: 'the item names this task id',
    proposal_link: 'a stored meeting proposal recorded this task',
    exact_text: 'the wording matches exactly',
    strong_text: 'the wording is contained in the task title',
  };
  const corroboration = match.corroboration.length
    ? `; corroborated by ${match.corroboration
        .map((value) => (value === 'owner' ? 'the same owner' : 'the same due date'))
        .join(' and ')}`
    : '';
  return `task "${match.taskTitle}" [${match.taskStatus || 'no status'}] (task ID: ${match.taskId}; ${basis[match.basis]}${corroboration})`;
}

function itemRef(item: ReviewActionItem): string {
  return item.itemNo ? `item ${item.itemNo}` : item.itemRef || 'item';
}

function itemLine(item: ReviewActionItem): string {
  const bits = [`${item.meetingLabel} — ${itemRef(item)}`, item.text];
  if (item.owner) bits.push(`owner ${item.owner}`);
  if (item.requiredDate) bits.push(`required ${item.requiredDate}`);
  return `- ${bits.join(' — ')} (meeting ID: ${item.meetingId})`;
}

export function renderProjectReviewSections(review: ProjectReview): string[] {
  const out: string[] = [];
  const totals = review.totals;

  out.push('');
  out.push('PROJECT REVIEW — RECORDED MEETING ACTIONS (application-computed; READ-ONLY: nothing was changed)');
  if (review.sources.meeting_minutes.state === 'failed') {
    out.push(
      `- Meeting minutes: UNKNOWN — the register could not be read (${
        review.sources.meeting_minutes.error ?? 'no reason recorded'
      }). This is NOT a meeting with zero actions.`
    );
  } else {
    out.push(
      `- ${review.meetingsConsidered} meeting record(s) examined; ${totals.recorded} recorded action item(s): ` +
        `${totals.represented} already represented by a task, ${totals.unrepresented} potentially unrepresented ` +
        `(candidate only — not proof that a task is missing), ${totals.uncertain} uncertain, ` +
        `${totals.notAction} recorded as a decision/note rather than an assignment.`
    );
  }
  if (review.sources.action_proposals.state === 'failed') {
    out.push(
      `- Stored meeting-proposal links: UNKNOWN — they could not be read (${
        review.sources.action_proposals.error ?? 'no reason recorded'
      }); matching used text and explicit references only.`
    );
  }
  if (review.meetingsUnreadable > 0) {
    out.push(
      `- ${review.meetingsUnreadable} meeting record(s) could not be read at all; their actions are UNKNOWN (see below).`
    );
  }
  if (review.legacyMeetings > 0) {
    out.push(
      `- ${review.legacyMeetings} meeting record(s) still store actions in the legacy decisions/actionItems shape; ` +
        'those actions are report-only and were not reconciled by identity.'
    );
  }
  if (review.malformedItems > 0) {
    out.push(`- ${review.malformedItems} saved item(s) are structurally unreadable and are not listed.`);
  }

  out.push('');
  out.push('RECORDED ACTIONS ALREADY REPRESENTED BY A TASK');
  const represented = review.items.filter((item) => item.classification === 'represented');
  if (review.sources.meeting_minutes.state === 'failed') {
    out.push('- UNKNOWN — the meeting minutes could not be read.');
  } else if (represented.length === 0) {
    out.push(
      '- None of the recorded actions read in this review has a supported task match. This is not proof that no action has a task.'
    );
  } else {
    for (const item of represented) {
      out.push(`${itemLine(item)} → ${item.representedBy ? matchLine(item.representedBy) : 'match not recorded'}`);
    }
  }

  out.push('');
  out.push('POTENTIALLY UNREPRESENTED ACTIONS — CANDIDATES, NOT PROOF OF A MISSING TASK');
  const unrepresented = review.items.filter(
    (item) => item.classification === 'unrepresented_candidate'
  );
  if (review.sources.meeting_minutes.state === 'failed') {
    out.push('- UNKNOWN — the meeting minutes could not be read.');
  } else if (unrepresented.length === 0) {
    out.push(
      '- No recorded action was left without a supported task match. Absence of a candidate does not prove every task exists; matching is deliberately conservative.'
    );
  } else {
    for (const item of unrepresented) {
      out.push(`${itemLine(item)} — ${item.uncertaintyReason}`);
    }
  }

  out.push('');
  out.push('UNCERTAIN RECORDED ACTIONS — the records cannot decide');
  const uncertain = review.items.filter((item) => item.classification === 'uncertain');
  if (uncertain.length === 0) {
    out.push('- None.');
  } else {
    for (const item of uncertain) {
      out.push(`${itemLine(item)} — ${item.uncertaintyReason}`);
    }
  }

  if (review.itemsOmitted > 0) {
    out.push(`… and ${review.itemsOmitted} further recorded item(s) beyond the listing bound.`);
  }

  out.push('');
  out.push(
    'ITEMS REQUIRING ATTENTION — application-computed suggestions (not facts and not changes)'
  );
  if (review.sources.meeting_minutes.state === 'failed' || review.attention.length === 0) {
    out.push(
      review.sources.meeting_minutes.state === 'failed'
        ? '- UNKNOWN — without the meeting minutes no recorded action can be assessed.'
        : '- No action-level item reached the review rule. The PRIORITIES section above is the project-wide rule.'
    );
  } else {
    for (const item of review.attention.slice(0, MAX_REVIEW_ATTENTION)) {
      const ids = item.evidence.length
        ? ` ${item.evidence.map((evidence) => `(ID: ${evidence.id})`).join(' ')}`
        : '';
      out.push(`- ${item.label} — ${item.detail}${ids}`);
    }
  }

  out.push('');
  out.push('EVIDENCE READ FOR THIS REVIEW (bounded; traceable)');
  const evidence = review.evidence;
  out.push(
    `- Profile ${evidence.profile}; ${evidence.selectedTotal} evidence row(s) selected, ` +
      `${evidence.usedChars}/${evidence.budgetChars} characters used.`
  );
  if (evidence.sections.length === 0) {
    out.push('- No evidence section was selected for this project and request.');
  } else {
    out.push(
      `- Sections: ${evidence.sections
        .map((section) => `${section.title} (${section.rows})`)
        .join('; ')}.`
    );
  }
  if (evidence.truncatedSections.length > 0) {
    out.push(
      `- Capped by the budget in: ${evidence.truncatedSections.join(', ')}. More rows exist in those registers.`
    );
  }
  if (evidence.omittedTypes.length > 0) {
    out.push(`- Categories omitted: ${evidence.omittedTypes.join(', ')}.`);
  }
  if (evidence.unavailable.length > 0) {
    out.push(
      `- Could not be read: ${evidence.unavailable.join(', ')}. An unread source is UNKNOWN, not empty.`
    );
  }
  out.push(
    `- ${evidence.sourceIds.length} distinct source id(s) were supplied; an interpretation may cite only these.`
  );

  if (review.unknowns.length > 0) {
    out.push('');
    out.push('REVIEW SOURCE LIMITATIONS');
    for (const unknown of review.unknowns) out.push(`- ${unknown}`);
  }

  if (review.items.some((item) => item.meetingDay)) {
    const newest = review.items
      .map((item) => item.meetingDay)
      .filter(Boolean)
      .sort()
      .at(-1);
    if (newest) {
      const day = new Date(`${newest}T12:00:00`).getTime();
      if (Number.isFinite(day)) out.push(`Newest meeting day among the listed actions: ${formatDate(day)}.`);
    }
  }

  return out;
}
