/**
 * 2026-11-10 — the deterministic Notebook-document → meeting link route.
 *
 * The owner's natural Icelandic request completed on first turn in only 1 of 4
 * live runs because the model sometimes LISTED notebooks and meetings instead of
 * calling `attach_meeting_minutes`. The app can settle this request itself when
 * the source and the meeting each resolve uniquely, so these cases pin the
 * classifier and the pure matching that make that safe:
 *
 *   • the live request matches;
 *   • a question, a prohibition, a new-meeting request and a structural document
 *     edit do NOT match;
 *   • a filename and an event title identify each other by their own words;
 *   • one shared word is not a match, and two equally good meetings are
 *     ambiguous (the caller asks, never guesses).
 */
import { describe, it, expect } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import {
  classifyMeetingSourceLinkRequest,
  documentsNamedInMessage,
  isMeetingDocumentName,
  matchMeetingForDocument,
  meetingsNamedInMessage,
} from '../lib/atlasRuntime/meetingSourceRoute';

const LIVE_REQUEST =
  'Atlas, ég setti fundargerð inn í Notebook fyrir þetta verkefni. Tengdu hana við réttan fund í fundargerðaskránni. Ekki hlaða skjalinu aftur upp.';

const DOC = {
  id: 'doc-006',
  name: 'G9 - Hönnunarfundur - nr 006.docx',
};
const EVENT = {
  id: 'ev-006',
  title: 'Hönnunarfundur 006',
  projectId: 'p1',
  startDate: Date.UTC(2026, 9, 27),
};

function route(message: string, options: { projectId?: string; activeProjectId?: string } = {}) {
  return classifyMeetingSourceLinkRequest({
    message,
    intent: classifyTurn(message),
    projectScope: options.projectId
      ? { kind: 'trusted', projectId: options.projectId, projectName: 'Project' }
      : { kind: 'none' },
    activeProjectId: options.activeProjectId,
  });
}

describe('meeting-source link classification', () => {
  it("matches the owner's live request on the open project", () => {
    const result = route(LIVE_REQUEST, { activeProjectId: 'p1' });
    expect(result.matched).toBe(true);
    expect(result.projectBasis).toBe('active');
  });

  it('matches the same request when the project is named explicitly', () => {
    const result = route(`${LIVE_REQUEST} Verkefni Alpha.`, { projectId: 'p1' });
    expect(result.matched).toBe(true);
    expect(result.projectBasis).toBe('named');
  });

  it('does not match a question', () => {
    expect(route('Should I attach the minutes document to the meeting?', { activeProjectId: 'p1' }).matched).toBe(false);
  });

  it('does not match a prohibition', () => {
    expect(
      route('Ekki tengja fundargerðarskjalið við fundinn.', { activeProjectId: 'p1' }).matched
    ).toBe(false);
  });

  it('does not match a request that would create a meeting', () => {
    expect(
      route('Búðu til fund og tengdu fundargerðarskjalið við hann.', { activeProjectId: 'p1' }).matched
    ).toBe(false);
  });

  it('does not match a structural document edit', () => {
    expect(route('Tengdu kaflann við innganginn í skýrslunni.', { activeProjectId: 'p1' }).matched).toBe(
      false
    );
  });

  it('does not match when no project is established', () => {
    expect(route(LIVE_REQUEST).matched).toBe(false);
  });
});

describe('meeting-source matching', () => {
  it('recognises a meeting document by its own name', () => {
    expect(isMeetingDocumentName(DOC.name)).toBe(true);
    expect(isMeetingDocumentName('Kostnaðaráætlun Rafkerfi.xlsx')).toBe(false);
  });

  it('matches a document to the meeting that shares its number and meeting word', () => {
    const match = matchMeetingForDocument(DOC.name, [EVENT]);
    expect(match.kind).toBe('resolved');
    expect(match.event?.id).toBe(EVENT.id);
    expect(match.shared).toContain('006');
  });

  it('one shared word is not a match', () => {
    const match = matchMeetingForDocument('Hönnunarfundur.docx', [
      { id: 'ev-x', title: 'Hönnunarfundur annað' },
    ]);
    expect(match.kind).toBe('none');
  });

  it('two equally good meetings are ambiguous, never chosen', () => {
    const match = matchMeetingForDocument(DOC.name, [
      EVENT,
      { id: 'ev-006b', title: 'Hönnunarfundur 006', projectId: 'p1' },
    ]);
    expect(match.kind).toBe('ambiguous');
    expect(match.candidates.map((e) => e.id).sort()).toEqual(['ev-006', 'ev-006b']);
  });

  it('finds a quoted document name', () => {
    const named = documentsNamedInMessage(`Tengdu "${DOC.name}" við fundinn.`, [DOC]);
    expect(named.map((d) => d.id)).toEqual([DOC.id]);
  });

  it('finds a quoted meeting title and leaves another quoted title unresolved', () => {
    const named = meetingsNamedInMessage(
      'Tengdu "G9 - Hönnunarfundur - nr 006.docx" við fundinn "Fundur annars verkefnis".',
      [EVENT]
    );
    expect(named.matches).toHaveLength(0);
    expect(named.unresolved).toEqual(['Fundur annars verkefnis']);
  });
});
