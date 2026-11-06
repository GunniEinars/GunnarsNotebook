/**
 * P1-B — deterministic ONE ATLAS answers follow the reply language.
 *
 * The daily-use acceptance reported English headings, notices, priorities and
 * review wording under an Icelandic request. These tests drive the REAL
 * deterministic renderers and the REAL reconciliation with English and
 * Icelandic, and assert that ONLY application-authored text changes: facts,
 * ids, counts, titles, meeting text and quoted source subjects are untouched.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildProjectOverview } from '../lib/projectIntelligence/overview';
import { renderProjectOverview } from '../lib/projectIntelligence/render';
import { renderProjectReviewSections } from '../lib/projectIntelligence/renderReview';
import { reconcileMeetingActions } from '../lib/projectIntelligence/review';
import { renderMeetingHandoffResponse } from '../lib/meetingTaskHandoff';
import { resolveOutputLanguage } from '../lib/outputLanguage';
import { tauriAdapter } from '../lib/tauriAdapter';
import { useSettingsStore } from '../store/useSettingsStore';
import { useLocaleStore } from '../store/useLocaleStore';
import { NOW, makeOverviewInput } from './fixtures/projectOverviewFixture';
import type { ProjectBriefing, ProjectReview } from '../lib/projectIntelligence/types';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';

const QUOTED_BODY = 'tryggja brunahólfun í kjallara';
const TASK_TITLE = 'Senda teikningar til Arkís';

function briefing(): ProjectBriefing {
  return {
    mode: 'briefing',
    sources: {
      commitments: { state: 'read' },
      communications: { state: 'read' },
      mailbox: {
        state: 'never_read',
        lastAttemptAt: null,
        lastSuccessfulSyncAt: null,
        reason: '',
        catchUpIncompleteAt: null,
        catchUpIncompleteReason: '',
      },
      mailboxState: { state: 'read' },
      notes: { state: 'read' },
    },
    notes: [],
    notesOtherCount: 0,
    foreignNotesDropped: 0,
    commitments: [
      {
        id: 'commit-1',
        title: 'Hringja í verkkaupa',
        status: 'pending',
        statusLabel: 'Pending',
        kind: 'reminder',
        kindLabel: 'Reminder',
        conditionType: 'always',
        conditionLabel: 'Always',
        triggerKind: 'schedule',
        scheduledAt: NOW + 86_400_000,
        scheduledIsEvaluation: false,
        recurrenceLabel: null,
        missionStatus: null,
        missionStatusLabel: null,
        evidence: { source: 'commitments', id: 'commit-1', label: 'Hringja í verkkaupa' },
      },
    ],
    communications: [
      {
        id: 'comm-1',
        timestamp: NOW - 3_600_000,
        kind: 'email',
        senderName: 'Synthetic Sender',
        senderEmail: 'sender@example.invalid',
        subject: 'Svör við brunahólfun',
        analysisState: 'pending',
        analysisStored: false,
        analysisAt: null,
        associationState: 'trusted',
        evidence: { source: 'communications', id: 'comm-1', label: 'Svör við brunahólfun' },
      },
    ],
    foreignCommitmentsDropped: 0,
    foreignCommunicationsDropped: 0,
    recency: {
      windowDays: 14,
      windowStart: NOW - 14 * 86_400_000,
      createdInWindow: 0,
      updatedInWindow: 0,
      totalRows: 0,
      withoutTimestamps: 0,
      baselineMode: 'none',
      baselineAt: null,
      changesSinceBaseline: null,
      deletionsDetectable: false,
    },
    unknowns: [],
  };
}

function reviewFixture(language: 'en' | 'is'): ProjectReview {
  const tasks = [
    {
      id: 'task-1',
      projectId: PROJECT,
      title: TASK_TITLE,
      status: 'todo',
      assignee: 'Anna Jónsdóttir',
      dueDate: NOW + 5 * 86_400_000,
    },
  ];
  const meetingMinutes = [
    {
      id: 'meeting-1',
      projectId: PROJECT,
      title: 'Project Alpha kickoff',
      meetingDate: '2026-10-25',
      data: {
        items: [
          { id: 'item-1', itemNo: '1', content: TASK_TITLE, actionBy: 'Anna Jónsdóttir' },
          { id: 'item-2', itemNo: '2', content: QUOTED_BODY, actionBy: 'Björn' },
          { id: 'item-3', itemNo: '3', content: 'Ákveðið að fresta steypu' },
        ],
      },
      createdAt: NOW - 86_400_000,
      updatedAt: NOW - 86_400_000,
    },
  ];
  const reconciliation = reconcileMeetingActions({
    projectId: PROJECT,
    tasks,
    meetingMinutes,
    proposals: [],
    proposalsFailed: false,
    minutesFailed: false,
    now: NOW,
    language,
  } as any);
  return {
    mode: 'review',
    sources: reconciliation.sources,
    meetingsConsidered: reconciliation.meetingsConsidered,
    meetingsUnreadable: reconciliation.meetingsUnreadable,
    legacyMeetings: reconciliation.legacyMeetings,
    malformedItems: reconciliation.malformedItems,
    items: reconciliation.items,
    itemsOmitted: reconciliation.itemsOmitted,
    totals: reconciliation.totals,
    attention: reconciliation.attention,
    evidence: {
      profile: 'project_brief',
      budgetChars: 5000,
      usedChars: 0,
      selectedTotal: 0,
      sourceIds: [],
      sections: [],
      omittedTypes: [],
      truncatedSections: [],
      unavailable: [],
    },
    unknowns: reconciliation.unknowns,
  };
}

afterEach(() => {
  useSettingsStore.setState({ language: 'auto' });
  useLocaleStore.setState({ uiLanguage: 'en' });
  vi.restoreAllMocks();
});

describe('P1-B — deterministic answers in Icelandic', () => {
  it('renders Icelandic headings, counts and UNKNOWN wording for a project status', () => {
    const en = renderProjectOverview(buildProjectOverview(makeOverviewInput(), 'en'), 'en');
    const is = renderProjectOverview(buildProjectOverview(makeOverviewInput(), 'is'), 'is');

    expect(en).toContain('FACTS — from project records');
    expect(en).toContain('FACTS — COUNTS FROM PROJECT RECORDS');
    expect(en).toContain('PRIORITIES — deterministic calculation');

    expect(is).toContain('STAÐREYNDIR — úr verkefnaskrám');
    expect(is).toContain('STAÐREYNDIR — FJÖLDI ÚR VERKEFNASSKRÁM');
    expect(is).toContain('FORGANGSRÖÐUN — ákvörðuð útreikningi');
    expect(is).toContain('Á LIÐNUM TÍMA');
    expect(is).toContain('ÓÞEKKT');
    expect(is).not.toContain('FACTS — from project records');
    expect(is).not.toContain('PRIORITIES — deterministic calculation');
    // Engine-authored limitation wording follows the same language when the
    // overview is GATHERED in it (the executor passes the reply language).
    expect(en).toContain('open task(s) have no due date');
    expect(is).toContain('Verkþættir án skiladags');
    expect(is).not.toContain('open task(s) have no due date');
  });

  it('keeps every project fact, count and quoted source value identical', () => {
    const input = makeOverviewInput();
    const overview = buildProjectOverview(input);
    const before = JSON.stringify(overview);
    const en = renderProjectOverview(overview, 'en');
    const is = renderProjectOverview(overview, 'is');

    // Rendering is read-only: the computed overview is unchanged.
    expect(JSON.stringify(overview)).toBe(before);

    // Same project identity and same numbers in both languages.
    expect(en).toContain(`Project: "${overview.project.name}"`);
    expect(is).toContain(`Verkefni: "${overview.project.name}"`);
    expect(en).toContain(`${overview.counts.tasks.total} tasks`);
    expect(is).toContain(`${overview.counts.tasks.total} verkþættir`);
    expect(en).toContain(`${overview.counts.tasks.open} open,`);
    expect(is).toContain(`${overview.counts.tasks.open} opin,`);

    // A task title is DATA and appears verbatim in both.
    const title =
      overview.overdue.tasks[0]?.label ??
      overview.milestones[0]?.label ??
      overview.phases[0]?.name;
    if (title) {
      expect(en).toContain(title);
      expect(is).toContain(title);
    }
  });

  it('renders Icelandic briefing headings, notices and preserved correspondence', () => {
    const overviewEn = {
      ...buildProjectOverview(makeOverviewInput(), 'en'),
      briefing: briefing(),
    };
    const overviewIs = {
      ...buildProjectOverview(makeOverviewInput(), 'is'),
      briefing: briefing(),
    };
    const en = renderProjectOverview(overviewEn, 'en');
    const is = renderProjectOverview(overviewIs, 'is');

    expect(en).toContain('COMMITMENTS — RECORDED RESPONSIBILITIES');
    expect(en).toContain('RECENT CORRESPONDENCE — RECORDED FACTS');

    expect(is).toContain('SKULDBINDINGAR — SKRÁÐAR ÁBYRGÐIR');
    expect(is).toContain('NÝLEG SAMSKIPTI — SKRÁÐAR STAÐREYNDIR');
    expect(is).toContain('Pósthólf: engin lestur er skráður');
    // Stored, user-authored values are never translated.
    expect(is).toContain('Hringja í verkkaupa');
    expect(is).toContain('Svör við brunahólfun');
    expect(is).toContain('Synthetic Sender');
  });

  it('renders Icelandic review sections and Icelandic uncertainty wording', () => {
    const review = reviewFixture('is');
    const text = renderProjectReviewSections(review, 'is').join('\n');
    const enText = renderProjectReviewSections(reviewFixture('en'), 'en').join('\n');

    expect(enText).toContain('PROJECT REVIEW — RECORDED MEETING ACTIONS');
    expect(enText).toContain('POTENTIALLY UNREPRESENTED ACTIONS');
    expect(text).toContain('VERKEFNAYFIRFERÐ — SKRÁÐAR FUNDARADGERÐIR');
    expect(text).toContain('SKRÁÐAR AÐGERÐIR SEM ERU ÞEGAR Í VERKÞÆTTI');
    expect(text).toContain('HUGSANLEGA ÓÚTHLUTAÐAR AÐGERÐIR');
    expect(text).toContain('ÓVISSAR SKRÁÐAR AÐGERÐIR');
    // The uncertainty wording is application-authored and now Icelandic.
    expect(text.toLowerCase()).toContain('tilgáta');
    expect(text).not.toContain('candidate, not proof');
    // Meeting text and the verbatim item quote survive untouched.
    expect(text).toContain(QUOTED_BODY);
    expect(text).toContain('Project Alpha kickoff');
    expect(text).toContain(TASK_TITLE);
  });

  it('renders Icelandic meeting-review handoff prose and keeps the meeting title', () => {
    const handoff = {
      version: 1 as const,
      projectId: PROJECT,
      projectName: 'Project Alpha',
      meetingId: 'meeting-1',
      meetingTitle: 'Project Alpha kickoff',
      meetingDate: '2026-10-25',
      selectedAt: NOW,
    };
    const en = renderMeetingHandoffResponse(handoff, 'title', 'en');
    const is = renderMeetingHandoffResponse(handoff, 'title', 'is');

    expect(en).toContain('MEETING SELECTED FOR REVIEW');
    expect(en).toContain('Selected by: the meeting title you named.');
    expect(is).toContain('FUNDUR VALINN TIL YFIRFERÐAR');
    expect(is).toContain('Valið út frá: fundarheiti sem þú nefndir.');
    expect(is).toContain('Project Alpha kickoff');
    expect(is).not.toContain('MEETING SELECTED FOR REVIEW');
  });

  it('follows the existing AI response-language rule (auto = the request language)', () => {
    useSettingsStore.setState({ language: 'auto' });
    useLocaleStore.setState({ uiLanguage: 'en' });
    expect(resolveOutputLanguage('Gefðu mér heildstæða samantekt á verkefni Alpha')).toBe('is');
    expect(resolveOutputLanguage('Give me a full summary of project Alpha')).toBe('en');
    // No language signal → the interface language is the display default.
    expect(resolveOutputLanguage('')).toBe('en');
    useLocaleStore.setState({ uiLanguage: 'is' });
    expect(resolveOutputLanguage('')).toBe('is');
    // An explicit setting wins over the request language.
    useSettingsStore.setState({ language: 'en' });
    expect(resolveOutputLanguage('Gefðu mér samantekt')).toBe('en');
    useSettingsStore.setState({ language: 'is' });
    expect(resolveOutputLanguage('Give me a summary')).toBe('is');
  });

  it('makes no provider call and no register write while rendering', () => {
    const invoke = vi.spyOn(tauriAdapter, 'invoke');
    const overview = { ...buildProjectOverview(makeOverviewInput()), briefing: briefing() };
    renderProjectOverview(overview, 'is');
    renderProjectReviewSections(reviewFixture('is'), 'is');
    renderMeetingHandoffResponse(
      {
        version: 1,
        projectId: PROJECT,
        projectName: 'Project Alpha',
        meetingId: 'meeting-1',
        meetingTitle: 'Project Alpha kickoff',
        meetingDate: '2026-10-25',
        selectedAt: NOW,
      },
      'latest',
      'is'
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it('the deterministic renderers import no provider or model service', () => {
    for (const rel of [
      'lib/projectIntelligence/render.ts',
      'lib/projectIntelligence/renderReview.ts',
      'lib/deterministicText.ts',
    ]) {
      const src = readFileSync(join(process.cwd(), 'src', 'renderer', rel), 'utf8');
      expect(src).not.toMatch(/ollamaService|cloudProviderFactory|streamChat|openRouterService/);
    }
  });
});
