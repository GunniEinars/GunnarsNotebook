/**
 * Relevance matching for the inbox watcher.
 *
 * This is the part most likely to look implemented and do nothing. Matching on
 * the full project name would be the obvious approach and would essentially
 * never fire: on the live project, real mail arrives titled
 * "RE: M-hús, loftræsing í varðveisluhúsi" and "Accepted: M-Hús samræming",
 * never "Menningarhúsið í Skagafirði". A watcher that silently matches nothing
 * is worse than no watcher, because it looks like it is working.
 *
 * The subjects and senders below are taken from the real mailbox.
 */

import { describe, it, expect } from 'vitest';
import {
  matchMessageToProject,
  isPollDue,
  pollLookbackHours,
  MIN_POLL_MINUTES,
  extractTicketRefs,
  dedupeTicketRefs,
  type InboxMessage,
  type ProjectRef,
} from '../lib/inboxWatcher';

const PROJECTS: ProjectRef[] = [
  { id: 'p-menning', name: 'Menningarhúsið í Skagafirði', projectNr: '25150001' },
  { id: 'p-olgerd', name: 'Ölgerðin', projectNr: '24090012' },
];

const msg = (over: Partial<InboxMessage> = {}): InboxMessage => ({
  entryId: 'E1',
  receivedAt: Date.now(),
  receivedText: '27.08.2026 08:20',
  senderName: 'Sigurður Orri Steinþórsson',
  senderEmail: 'sigurdur@example.is',
  subject: '',
  body: '',
  unread: true,
  hasAttachments: false,
  attachments: [],
  ...over,
});

describe('what real mail looks like', () => {
  it('matches the abbreviation people actually use in subject lines', () => {
    // The real message. Nobody types the full project name.
    const hit = matchMessageToProject(
      msg({ subject: 'RE: M-hús, loftræsing í varðveisluhúsi' }),
      PROJECTS
    );
    expect(hit).not.toBeNull();
    expect(hit!.projectId).toBe('p-menning');
  });

  it('matches a meeting acceptance for the same project', () => {
    const hit = matchMessageToProject(msg({ subject: 'Accepted: M-Hús samræming' }), PROJECTS);
    expect(hit?.projectId).toBe('p-menning');
  });

  it('matches on the project number, which is how Verkis files things', () => {
    const hit = matchMessageToProject(
      msg({ subject: 'Reikningur', body: 'Varðar verk 25150001 — sjá viðhengi.' }),
      PROJECTS
    );
    expect(hit?.projectId).toBe('p-menning');
    expect(hit?.matchedOn).toContain('25150001');
  });

  it('matches the full name when it is spelled out', () => {
    const hit = matchMessageToProject(
      msg({ subject: 'Menningarhúsið í Skagafirði — verkfundur' }),
      PROJECTS
    );
    expect(hit?.projectId).toBe('p-menning');
  });

  it('finds the project named in the body when the subject is generic', () => {
    const hit = matchMessageToProject(
      msg({ subject: 'Fundargerð', body: 'Meðfylgjandi er fundargerð vegna Ölgerðin verkefnisins.' }),
      PROJECTS
    );
    expect(hit?.projectId).toBe('p-olgerd');
  });
});

describe('what it must NOT match', () => {
  it('ignores unrelated mail', () => {
    expect(matchMessageToProject(msg({ subject: 'Your Amazon order has shipped' }), PROJECTS)).toBeNull();
  });

  it('ignores an automated digest that names no project', () => {
    // The real one: an Autodesk Forma hourly summary sits in this inbox.
    expect(
      matchMessageToProject(msg({ subject: 'Hourly summary: 3 new updates', senderName: 'Autodesk Forma' }), PROJECTS)
    ).toBeNull();
  });

  it('does not match on a short or missing project number', () => {
    const thin: ProjectRef[] = [{ id: 'p1', name: 'Verk', projectNr: '12' }];
    expect(matchMessageToProject(msg({ subject: 'Invoice 12 attached' }), thin)).toBeNull();
  });

  it('returns null when there are no live projects', () => {
    expect(matchMessageToProject(msg({ subject: 'M-hús' }), [])).toBeNull();
  });
});

describe('sender continuity', () => {
  it('matches a reply from someone already corresponding on the project', () => {
    // A bare "RE:" with no project reference is exactly the case that would
    // otherwise be missed — and it is usually the RFI answer that matters.
    const known = new Map([['p-menning', ['sigurdur@example.is']]]);
    const hit = matchMessageToProject(msg({ subject: 'RE: your question' }), PROJECTS, known);
    expect(hit?.projectId).toBe('p-menning');
    expect(hit?.matchedOn).toContain('already corresponds');
  });

  it('does not match a stranger with an unrelated subject', () => {
    const known = new Map([['p-menning', ['someone-else@example.is']]]);
    expect(matchMessageToProject(msg({ subject: 'RE: your question' }), PROJECTS, known)).toBeNull();
  });
});

describe('the match is explainable', () => {
  it('always says WHY it matched, so a false positive can be diagnosed', () => {
    const hit = matchMessageToProject(msg({ subject: 'M-hús loftræsing' }), PROJECTS);
    expect(hit!.matchedOn).toBeTruthy();
    expect(hit!.matchedOn.length).toBeGreaterThan(3);
  });
});

describe('the interval you set is the interval it uses', () => {
  it('honours 60 minutes — one check per hour, not one per cycle', () => {
    // The loop ticks far more often than the poll interval; without this gate
    // the watcher would open a COM connection to Outlook on every tick.
    const last = Date.UTC(2026, 7, 28, 9, 0, 0);
    expect(isPollDue(last, 60, last + 35 * 60_000)).toBe(false); // one loop cycle later
    expect(isPollDue(last, 60, last + 59 * 60_000)).toBe(false);
    expect(isPollDue(last, 60, last + 60 * 60_000)).toBe(true);
  });

  it('honours a short interval too', () => {
    const last = Date.UTC(2026, 7, 28, 9, 0, 0);
    expect(isPollDue(last, 15, last + 14 * 60_000)).toBe(false);
    expect(isPollDue(last, 15, last + 15 * 60_000)).toBe(true);
  });

  it('never polls faster than the floor, whatever is stored', () => {
    // The guarantee that matters: opening a COM connection to Outlook is not
    // free, so no stored value can make it poll every tick.
    const last = Date.UTC(2026, 7, 28, 9, 0, 0);
    for (const bad of [0, 1, -5, NaN, undefined, null]) {
      expect(isPollDue(last, bad as any, last + (MIN_POLL_MINUTES - 1) * 60_000)).toBe(false);
    }
  });

  it('falls back to the default interval when the setting is missing or corrupt', () => {
    // Absent is not the same as "as fast as allowed" — an unset value should
    // behave like the shipped default (30 min), not the 10-minute floor.
    const last = Date.UTC(2026, 7, 28, 9, 0, 0);
    for (const missing of [undefined, null, NaN, 0]) {
      expect(isPollDue(last, missing as any, last + 29 * 60_000)).toBe(false);
      expect(isPollDue(last, missing as any, last + 30 * 60_000)).toBe(true);
    }
  });

  it('clamps a deliberately too-small value up to the floor', () => {
    const last = Date.UTC(2026, 7, 28, 9, 0, 0);
    expect(isPollDue(last, 1, last + 9 * 60_000)).toBe(false);
    expect(isPollDue(last, 1, last + MIN_POLL_MINUTES * 60_000)).toBe(true);
  });

  it('polls immediately on the first run', () => {
    expect(isPollDue(0, 60, Date.now())).toBe(true);
  });

  it('looks back over twice the interval so nothing falls between windows', () => {
    // A message arriving moments before a poll would otherwise be missed.
    expect(pollLookbackHours(60)).toBe(2);
    expect(pollLookbackHours(120)).toBe(4);
    expect(pollLookbackHours(10)).toBe(2); // floor
  });
});

// The real Forma digest that started this fix: Atlas never acted on it. The
// project header sits past the old 600-char match window and past the old
// 300-char prompt-visible window; neither number was chosen by measurement of
// a real message before now.
const FORMA_DIGEST_BODY = `ARKIS EU • Menningarhús Skagafirði

Hourly summary
Hi Gunnar, you have 2 updates this hour

Updates (2 items)

Issues (2)

Issue #134 - LAG/ARK þurf samræma hér og lagnir inn í vegg Coordination of 22 PREMIUM [5093392]
Overdue Aug 20, 2026
6:49 AM Örn Jóhannesson added a comment: @Heimir F Hauksson varmatapið í herberginu er að m...
PENDING | Assigned to Adam Úlfur Arciszewski

Issue #163 - LAG/ARK, hitalagnir 75 clashes across 2 Clash Groups
Overdue Aug 20, 2026
6:58 AM Örn Jóhannesson added a comment: @Heimir F Hauksson hún er farin út núna
PENDING | Assigned to Adam Úlfur Arciszewski`;

describe('the Forma digest, verbatim', () => {
  const projects: ProjectRef[] = [{ id: 'p-menning', name: 'Menningarhús í Skagafirði', projectNr: '25150001' }];

  it('matches the renamed project from the body', () => {
    const hit = matchMessageToProject(
      msg({ subject: 'Hourly summary: 2 new updates', senderName: 'Autodesk Forma', body: FORMA_DIGEST_BODY }),
      projects
    );
    expect(hit?.projectId).toBe('p-menning');
  });

  it('extracts the issue numbers Atlas needs to act on them individually', () => {
    expect(extractTicketRefs(FORMA_DIGEST_BODY).sort()).toEqual(['134', '163']);
  });

  it('still matches when boilerplate pushes the project name past the OLD 600-char window', () => {
    // Outlook's HTML-to-plain-text conversion of a marketing-style digest can
    // carry a "view in browser" / tracking preamble ahead of the visible
    // content. This pads past 600 chars (but stays under the new 1600) to
    // prove the widened window is what makes the difference, not the rename.
    const boilerplate = 'View this email in your browser. '.repeat(20); // ~700 chars
    const padded = `${boilerplate}\n\n${FORMA_DIGEST_BODY}`;
    expect(padded.length).toBeGreaterThan(600);
    expect(padded.length).toBeLessThan(1600);
    const hit = matchMessageToProject(msg({ subject: 'Hourly summary', body: padded }), projects);
    expect(hit?.projectId).toBe('p-menning');
  });
});

describe('digest dedup', () => {
  it('is not suppressed the first time an issue is seen', () => {
    const result = dedupeTicketRefs(FORMA_DIGEST_BODY, []);
    expect(result.suppressed).toBe(false);
    expect(result.newRefs.sort()).toEqual(['134', '163']);
  });

  it('suppresses a repeat digest once both issues are already logged', () => {
    const result = dedupeTicketRefs(FORMA_DIGEST_BODY, ['134', '163']);
    expect(result.suppressed).toBe(true);
    expect(result.newRefs).toEqual([]);
  });

  it('still surfaces a digest that adds one genuinely new issue', () => {
    const withNewIssue = `${FORMA_DIGEST_BODY}\n\nIssue #171 - New clash detected\nPENDING`;
    const result = dedupeTicketRefs(withNewIssue, ['134', '163']);
    expect(result.suppressed).toBe(false);
    expect(result.newRefs).toEqual(['171']);
  });

  it('never suppresses ordinary correspondence with no ticket numbers', () => {
    const result = dedupeTicketRefs('Sæll Gunnar, meðfylgjandi eru athugasemdir okkar.', ['134']);
    expect(result.suppressed).toBe(false);
    expect(result.refs).toEqual([]);
  });
});
