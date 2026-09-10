/**
 * A tool the loop is TOLD to use must be a tool the loop is ALLOWED to use.
 *
 * `planningLayer.ts` validates a plan against `AUTONOMOUS_TOOL_WHITELIST` and, on
 * the first step that is not in it, discards the ENTIRE plan:
 *
 *     if (!AUTONOMOUS_TOOL_WHITELIST.has(step.toolName)) {
 *       appWarn(... `Disallowed tool proposed: ${step.toolName} — rejecting whole plan`);
 *       return null;
 *     }
 *
 * That is the right behaviour for a tool Atlas invented. It is a silent, total
 * failure for a tool Atlas was INSTRUCTED to call — and five of them were:
 *
 *   • `log_email`         — inboxWatcher block: "Use log_email to put it on the project record"
 *   • `update_email`      — correspondence block: "Use update_email ... to mark one handled"
 *   • `update_deliverable`— deliverables block: "Use update_deliverable ... to move status or re-date"
 *   • `update_event`      — calendar block: "update_event with the [id:xxx] to add an agenda"
 *   • `link_entities`     — impact-links + inbox blocks: "record it with link_entities"
 *
 * The consequence was not a visible error. The watchers matched mail and meetings,
 * `observationLayer` rendered the rows with their ids, the prompt told Atlas exactly
 * what to do with them, Atlas complied — and the plan was thrown away whole,
 * including any *other* action in the same cycle. The Outlook→project pipeline
 * appeared to do nothing, and the only trace was an `appWarn` nobody reads. The
 * blast radius was wider than the blocked verb: one blocked step lost the whole
 * cycle's work.
 *
 * The rule this pins is a SHAPE, not those five names: scan what the prompt
 * builders actually EMIT, and fail on any tool named there that the whitelist does
 * not permit. Scanning the rendered prompt rather than the source is deliberate —
 * source scanning trips over doc comments (`fetch_inbox` is discussed in
 * `inboxWatcher.ts`'s header but never offered to the model) and would either go
 * vacuous or cry wolf.
 */

import { describe, it, expect } from 'vitest';
import { buildUserPrompt } from '../lib/autonomousAgent/planningLayer';
import { renderInboxMatchesForPrompt } from '../lib/inboxWatcher';
import { renderCalendarMatchesForPrompt } from '../lib/calendarWatcher';
import { AUTONOMOUS_TOOL_WHITELIST } from '../lib/autonomousAgent/types';
import { getChatTools } from '../lib/toolSchemas';
import { isSignificantAction, buildRoutineNarration } from '../lib/autonomousAgent/reportingLayer';
import type { AgentObservation, AgentGoal } from '../lib/autonomousAgent/types';

const PROJECT_ID = 'p1';

/** Verbs that change something the user owns, as opposed to reading it. */
const WRITE_VERB = /^(create|update|add|log|link|delete|reschedule|scaffold|refine|send)_/;

const GOALS: AgentGoal[] = [
  {
    id: 'g1',
    projectId: PROJECT_ID,
    description: 'Keep the project current',
    status: 'active',
    createdAt: 0,
    updatedAt: 0,
    steps: [],
  },
];

/**
 * An observation in which EVERY optional section is populated, so every ACTION
 * instruction the prompt can emit is emitted. A section that stays empty renders
 * no instruction and would hide exactly the mismatch this test exists to find.
 */
function fullyPopulatedObservation(): AgentObservation {
  return {
    projectId: PROJECT_ID,
    projectName: 'Menningarhúsið í Skagafirði',
    taskSummary: { total: 12, todo: 6, inProgress: 3, done: 3, overdue: 4 },
    deadlineSummary: { upcoming7d: 2, upcoming30d: 5, overdue: 4 },
    docSummary: { kbCount: 2, folderAttached: true, docCount: 51 },
    briefSummary: { hasBrief: true, phase: 'verkhönnun', lastUpdated: null },
    stalledItems: 2,
    recentChanges: 3,
    // Field names are the ones the real observation carries — an RFI row is keyed
    // `subject` and a transmittal `title`, not a generic `label`. A fixture that
    // invents field names passes while the code under test reads `undefined`.
    overdueTasks: [
      {
        id: 'aaaaaaaa-1111-4111-8111-111111111111',
        title: 'Steypuvinna',
        status: 'todo',
        priority: 'high',
        dueDate: '2026-09-01',
        daysOverdue: 9,
      },
    ],
    stalledTasks: [],
    upcomingTasks: [],
    rfiSummary: {
      openCount: 3,
      overdueCount: 1,
      topOverdue: [
        { id: 'bbbbbbbb-1111-4111-8111-111111111111', subject: 'RFI-007 — Loftræsing', daysOverdue: 6 },
      ],
    },
    transmittalSummary: {
      pendingCount: 1,
      topPending: [
        { id: 'cccccccc-1111-4111-8111-111111111111', title: 'TR-012 — Teikningasett', daysSent: 8 },
      ],
    },
    riskSummary: {
      openCount: 3,
      criticalCount: 1,
      highCount: 1,
      topRisks: [{ id: 'dddddddd-1111-4111-8111-111111111111', title: 'Mikil vexti á fjárfærslum', score: 25 }],
    },
    submittalSummary: {
      pendingReviewCount: 2,
      overdueCount: 1,
      topOverdue: [{ id: 'eeeeeeee-1111-4111-8111-111111111111', title: 'Stálgrind', daysOverdue: 12 }],
    },
    changeOrderSummary: {
      pendingCount: 1,
      stalePendingCount: 1,
      pendingCostImpact: 4_500_000,
      topPending: [
        {
          id: 'ffffffff-1111-4111-8111-111111111111',
          label: 'CO-007 — Viðbótarburðarvirki',
          costImpact: 4_500_000,
          daysWaiting: 21,
          isTilkynning: false,
        },
      ],
    },
    procurementSummary: {
      packageCount: 2,
      packagesAtRisk: 1,
      bidsExpiringSoon: 1,
      bidsExpired: 1,
      overdueQueries: 1,
      topSignals: ['[bidder id:11111111-1111-4111-8111-111111111111] Ístak bid expires in 9 days'],
    },
    coordinationSummary: {
      interfaceCount: 4,
      blockedCount: 1,
      overdueCount: 1,
      dueSoonCount: 1,
      gateAtRiskCount: 1,
      nextGate: { name: 'Gate 2 — Verkhönnun', daysUntil: 10 },
      topSignals: ['STOPP: [id:22222222-1111-4111-8111-111111111111] ARK→BURD'],
    },
    photoSummary: { flaggedCount: 2, criticalSafetyCount: 1 },
    emailSummary: {
      actionRequiredCount: 2,
      urgentCount: 1,
      topSignals: [
        {
          id: '33333333-1111-4111-8111-111111111111',
          subject: 'RE: M-hús, loftræsing',
          sender: 'Birgir Teitsson',
          daysOld: 4,
          urgency: 'urgent',
        },
      ],
    },
    meetingSummary: {
      recordedCount: 3,
      daysSinceLast: 6,
      openActionItems: [{ meetingNo: 'FS-013-05', text: 'Ljúka við lagnaleiðir', owner: 'ARK' }],
    },
    deliverableSummary: {
      openCount: 9,
      overdueCount: 2,
      topOverdue: [
        { id: '44444444-1111-4111-8111-111111111111', title: 'Grunnmyndir', code: 'A-101', daysOverdue: 11 },
      ],
    },
    calendarSummary: {
      next7dCount: 2,
      upcoming: [
        { id: '55555555-1111-4111-8111-111111111111', title: 'Verkfundur 14', daysUntil: 3, type: 'meeting' },
      ],
    },
    linkSummary: {
      count: 1,
      edges: [
        {
          fromType: 'rfi',
          fromLabel: 'RFI-007',
          relation: 'affects',
          toType: 'task',
          toLabel: 'Steypuvinna',
        },
      ],
    },
    urgencyScore: 18,
    healthScore: 42,
  };
}

/** Everything the model is shown in a cycle where both watchers found something. */
function everyPromptTheLoopEmits(): string {
  const inbox = renderInboxMatchesForPrompt(
    [
      {
        message: {
          entryId: 'E1',
          receivedAt: Date.now(),
          receivedText: 'í dag 09:14',
          senderName: 'Birgir Teitsson',
          senderEmail: 'birgir@arkis.is',
          subject: 'RE: M-hús, loftræsing í varðveisluhúsi',
          body: 'Við þurfum svar við fyrirspurn #134 fyrir föstudag.',
          unread: true,
          hasAttachments: false,
          attachments: [],
        },
        projectId: PROJECT_ID,
        projectName: 'Menningarhúsið í Skagafirði',
        matchedOn: 'abbreviation "M-hús"',
        newTicketRefs: ['134'],
      },
    ],
    PROJECT_ID
  );

  const calendar = renderCalendarMatchesForPrompt(
    [
      {
        meeting: {
          entryId: 'C1',
          globalId: 'G1',
          subject: 'Verkfundur 14 — M-hús',
          startAt: Date.now() + 3 * 86_400_000,
          endAt: Date.now() + 3 * 86_400_000 + 3_600_000,
          startText: '13.09.2026 10:00',
          location: 'Verkís, Ofanleiti 2',
          organizerName: 'Gunnar',
          requiredAttendees: 'ARK; BURD',
          body: 'Dagskrá ekki tilbúin.',
          isRecurring: false,
        },
        projectId: PROJECT_ID,
        projectName: 'Menningarhúsið í Skagafirði',
        matchedOn: 'abbreviation "M-hús"',
      },
    ],
    PROJECT_ID
  );

  return [buildUserPrompt(fullyPopulatedObservation(), GOALS, ''), inbox, calendar].join('\n\n');
}

/** Tool names that really exist, as named anywhere in the loop's prompts. */
function toolsNamedInPrompt(prompt: string): string[] {
  const real = new Set(getChatTools().map((t) => t.function.name));
  const found = new Set<string>();
  for (const m of prompt.matchAll(/[a-z][a-z0-9]*(?:_[a-z0-9]+)+/g)) {
    if (real.has(m[0])) found.add(m[0]);
  }
  return [...found].sort();
}

describe('the autonomous loop may call every tool its prompts instruct', () => {
  it('names at least a dozen real tools — the scan is not silently finding nothing', () => {
    // Guards the guard: if the prompt builders change shape and this scan starts
    // matching nothing, the suite must fail loudly rather than pass vacuously.
    expect(toolsNamedInPrompt(everyPromptTheLoopEmits()).length).toBeGreaterThan(12);
  });

  it('never instructs a tool the whitelist would reject', () => {
    const named = toolsNamedInPrompt(everyPromptTheLoopEmits());
    const blocked = named.filter((t) => !AUTONOMOUS_TOOL_WHITELIST.has(t));

    expect(
      blocked,
      `The loop's prompt tells Atlas to call ${blocked.join(', ')}, but ` +
        `AUTONOMOUS_TOOL_WHITELIST does not permit it. planningLayer discards the ` +
        `WHOLE plan on the first disallowed step, so a cycle that follows this ` +
        `instruction loses every action it planned. Either whitelist the tool or ` +
        `stop instructing it.`
    ).toEqual([]);
  });

  it.each([
    ['log_email', 'files matched Outlook mail onto the project record'],
    ['update_email', 'closes out correspondence so it stops being re-flagged every cycle'],
    ['update_deliverable', 're-dates a late drawing, which is what the client notices'],
    ['update_event', 'puts an agenda on a meeting the calendar watcher found'],
    ['link_entities', 'records a dependency so downstream impact is derivable next time'],
  ])('keeps %s reachable — it %s', (tool) => {
    // Pinned by name as well as by shape: these five are the incident. The shape
    // rule above catches the next one, this catches a silent revert of this one.
    expect(AUTONOMOUS_TOOL_WHITELIST.has(tool)).toBe(true);
  });

  it('reports every write it is allowed to make', () => {
    // The other half of reachability: an action Atlas is permitted to take and
    // then never mentions is invisible work on the user's own records. This was
    // a hand-listed allowlist of 14 names, and procurement, coordination and
    // bidder writes were all absent — so the loop had always advanced a
    // discipline interface or extended a bid validity in total silence.
    const unreported = [...AUTONOMOUS_TOOL_WHITELIST].filter(
      (t) => WRITE_VERB.test(t as string) && !isSignificantAction(t as string)
    );
    expect(
      unreported,
      `${unreported.join(', ')} can be executed by the loop but is classified as ` +
        `insignificant, so the user is told nothing — no chat narration at the ` +
        `desk and no notification away from it.`
    ).toEqual([]);
  });

  it('phrases every write it is allowed to make in words, not a tool name', () => {
    // `buildRoutineNarration` falls back to "Ran update bidder", which is a log
    // line read aloud. Atlas is meant to sound like a person doing the work.
    const unphrased = [...AUTONOMOUS_TOOL_WHITELIST]
      .filter((t) => WRITE_VERB.test(t as string) && t !== 'send_telegram_message')
      .filter((t) =>
        buildRoutineNarration({
          toolName: t as string,
          projectName: '',
          resultSummary: '',
          reasoning: '',
        } as never).startsWith('Ran ')
      );
    expect(unphrased, `no narration phrase for: ${unphrased.join(', ')}`).toEqual([]);
  });

  it('every whitelisted tool is a tool that actually exists', () => {
    // The mirror-image drift: a whitelist entry for a tool that was renamed or
    // removed is an action Atlas can propose and never successfully run.
    const real = new Set(getChatTools().map((t) => t.function.name));
    // `list_rfi` (singular) and the two scaffold verbs are real handlers reached
    // outside the advertised catalogue — see toolExecutor's scaffold dispatch.
    const reachedOutsideCatalogue = new Set([
      'list_rfi',
      'scaffold_project_comprehensive',
      'refine_scaffold',
      'search_knowledge',
      'link_knowledge_base_to_project',
      'send_telegram_message',
    ]);
    const unknown = [...AUTONOMOUS_TOOL_WHITELIST].filter(
      (t) => !real.has(t as string) && !reachedOutsideCatalogue.has(t as string)
    );
    expect(unknown).toEqual([]);
  });
});
