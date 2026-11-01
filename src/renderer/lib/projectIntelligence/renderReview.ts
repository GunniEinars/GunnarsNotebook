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
 *
 * LOCALIZATION: headings, notices and matching vocabulary are application-authored
 * and follow the reply language. Meeting text, item text, owners, dates, task
 * titles and statuses are DATA and are never translated.
 */

import { formatDate } from '../dateFormat';
import { MAX_REVIEW_ATTENTION } from './review';
import { counted, dt } from '../deterministicText';
import type { OutputLanguage } from '../outputLanguage';
import type { ProjectReview, ReviewActionItem, ReviewActionMatch } from './types';

type L = OutputLanguage;

function matchBasisLabel(language: L, basis: ReviewActionMatch['basis']): string {
  if (language === 'en') {
    const english: Record<ReviewActionMatch['basis'], string> = {
      stored_reference: 'the item names this task id',
      proposal_link: 'a stored meeting proposal recorded this task',
      exact_text: 'the wording matches exactly',
      strong_text: 'the wording is contained in the task title',
    };
    return english[basis];
  }
  const key: Record<ReviewActionMatch['basis'], string> = {
    stored_reference: 'matchBasisStoredReference',
    proposal_link: 'matchBasisProposalLink',
    exact_text: 'matchBasisExactText',
    strong_text: 'matchBasisStrongText',
  };
  return dt(language, key[basis]);
}

function matchLine(language: L, match: ReviewActionMatch): string {
  const corroboration = match.corroboration.length
    ? dt(language, 'matchCorroboration', {
        values: match.corroboration
          .map((value) =>
            value === 'owner' ? dt(language, 'matchCorroborationOwner') : dt(language, 'matchCorroborationDue')
          )
          .join(dt(language, 'matchCorroborationJoiner')),
      })
    : '';
  return dt(language, 'matchLine', {
    task: match.taskTitle,
    status: match.taskStatus || dt(language, 'noStatus'),
    id: match.taskId,
    basis: matchBasisLabel(language, match.basis),
    corroboration,
  });
}

function itemRef(language: L, item: ReviewActionItem): string {
  return item.itemNo
    ? dt(language, 'reviewItemNo', { no: item.itemNo })
    : item.itemRef || dt(language, 'reviewItemDefault');
}

function itemLine(language: L, item: ReviewActionItem): string {
  const bits = [
    dt(language, 'reviewItemRefLine', { meeting: item.meetingLabel, ref: itemRef(language, item) }),
    item.text,
  ];
  if (item.owner) bits.push(dt(language, 'reviewItemOwner', { owner: item.owner }));
  if (item.requiredDate) bits.push(dt(language, 'reviewItemRequired', { date: item.requiredDate }));
  return dt(language, 'reviewItemLine', { bits: bits.join(' — '), id: item.meetingId });
}

export function renderProjectReviewSections(review: ProjectReview, language: L = 'en'): string[] {
  const out: string[] = [];
  const totals = review.totals;

  out.push('');
  out.push(dt(language, 'reviewHeader'));
  if (review.sources.meeting_minutes.state === 'failed') {
    out.push(
      dt(language, 'reviewMinutesUnknown', {
        error: review.sources.meeting_minutes.error ?? dt(language, 'noReasonRecorded'),
      })
    );
  } else {
    out.push(
      dt(language, 'reviewTotals', {
        meetings: counted(language, review.meetingsConsidered, 'unitMinutesOne', 'unitMinutesOther'),
        recorded: counted(language, totals.recorded, 'unitActionItemOne', 'unitActionItemOther'),
        represented: totals.represented,
        unrepresented: totals.unrepresented,
        uncertain: totals.uncertain,
        notAction: totals.notAction,
      })
    );
  }
  if (review.sources.action_proposals.state === 'failed') {
    out.push(
      dt(language, 'reviewProposalsUnknown', {
        error: review.sources.action_proposals.error ?? dt(language, 'noReasonRecorded'),
      })
    );
  }
  if (review.meetingsUnreadable > 0) {
    out.push(dt(language, 'reviewUnreadable', { n: review.meetingsUnreadable }));
  }
  if (review.legacyMeetings > 0) {
    out.push(dt(language, 'reviewLegacy', { n: review.legacyMeetings }));
  }
  if (review.malformedItems > 0) {
    out.push(dt(language, 'reviewMalformed', { n: review.malformedItems }));
  }

  out.push('');
  out.push(dt(language, 'reviewRepresentedHeader'));
  const represented = review.items.filter((item) => item.classification === 'represented');
  if (review.sources.meeting_minutes.state === 'failed') {
    out.push(dt(language, 'reviewMinutesUnknownShort'));
  } else if (represented.length === 0) {
    out.push(dt(language, 'reviewRepresentedNone'));
  } else {
    for (const item of represented) {
      out.push(
        dt(language, 'reviewRepresentedLine', {
          item: itemLine(language, item),
          match: item.representedBy
            ? matchLine(language, item.representedBy)
            : dt(language, 'reviewMatchNotRecorded'),
        })
      );
    }
  }

  out.push('');
  out.push(dt(language, 'reviewUnrepresentedHeader'));
  const unrepresented = review.items.filter(
    (item) => item.classification === 'unrepresented_candidate'
  );
  if (review.sources.meeting_minutes.state === 'failed') {
    out.push(dt(language, 'reviewMinutesUnknownShort'));
  } else if (unrepresented.length === 0) {
    out.push(dt(language, 'reviewUnrepresentedNone'));
  } else {
    for (const item of unrepresented) {
      out.push(`${itemLine(language, item)} — ${item.uncertaintyReason}`);
    }
  }

  out.push('');
  out.push(dt(language, 'reviewUncertainHeader'));
  const uncertain = review.items.filter((item) => item.classification === 'uncertain');
  if (uncertain.length === 0) {
    out.push(dt(language, 'reviewUncertainNone'));
  } else {
    for (const item of uncertain) {
      out.push(`${itemLine(language, item)} — ${item.uncertaintyReason}`);
    }
  }

  if (review.itemsOmitted > 0) {
    out.push(dt(language, 'reviewOmitted', { n: review.itemsOmitted }));
  }

  out.push('');
  out.push(dt(language, 'reviewAttentionHeader'));
  if (review.sources.meeting_minutes.state === 'failed' || review.attention.length === 0) {
    out.push(
      review.sources.meeting_minutes.state === 'failed'
        ? dt(language, 'reviewAttentionUnknown')
        : dt(language, 'reviewAttentionNone')
    );
  } else {
    for (const item of review.attention.slice(0, MAX_REVIEW_ATTENTION)) {
      const ids = item.evidence.length
        ? ` ${item.evidence.map((evidence) => dt(language, 'idSuffix', { id: evidence.id })).join(' ')}`
        : '';
      out.push(dt(language, 'reviewAttentionLine', { label: item.label, detail: item.detail, ids }));
    }
  }

  out.push('');
  out.push(dt(language, 'reviewEvidenceHeader'));
  const evidence = review.evidence;
  out.push(
    dt(language, 'reviewEvidenceProfile', {
      profile: evidence.profile,
      rows: evidence.selectedTotal,
      used: evidence.usedChars,
      budget: evidence.budgetChars,
    })
  );
  if (evidence.sections.length === 0) {
    out.push(dt(language, 'reviewEvidenceNoSections'));
  } else {
    out.push(
      dt(language, 'reviewEvidenceSections', {
        sections: evidence.sections
          .map((section) => dt(language, 'reviewEvidenceSection', { title: section.title, rows: section.rows }))
          .join('; '),
      })
    );
  }
  if (evidence.truncatedSections.length > 0) {
    out.push(dt(language, 'reviewEvidenceCapped', { sections: evidence.truncatedSections.join(', ') }));
  }
  if (evidence.omittedTypes.length > 0) {
    out.push(dt(language, 'reviewEvidenceOmitted', { types: evidence.omittedTypes.join(', ') }));
  }
  if (evidence.unavailable.length > 0) {
    out.push(dt(language, 'reviewEvidenceUnavailable', { sources: evidence.unavailable.join(', ') }));
  }
  out.push(dt(language, 'reviewEvidenceSources', { n: evidence.sourceIds.length }));

  if (review.unknowns.length > 0) {
    out.push('');
    out.push(dt(language, 'reviewLimitationsHeader'));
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
      if (Number.isFinite(day)) out.push(dt(language, 'reviewNewestDay', { date: formatDate(day) }));
    }
  }

  return out;
}
